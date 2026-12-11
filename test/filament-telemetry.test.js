const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
const { FilamentAssessment } = require('../lib/filament-assessment');
const { FilamentTelemetry } = require('../lib/filament-telemetry');
const { SpoolDebits } = require('../lib/spool-debits');
const { Spoolman } = require('../lib/spoolman');
const { AnycubicDriver } = require('../drivers/anycubic');

function fixture(t, spoolman = { url: new URL('http://spoolman:8000'), useWeight: async () => {} }) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'filament-telemetry-'));
  const expenses = new ExpenseStore(dir);
  t.after(() => { expenses.db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const job = { id: 'j1', printerId: 'p', startedAt: 1000, outcome: 'completed' };
  const roll = { id: 'local-1', printerId: 'p', slot: 0, installedAt: 900, spoolmanId: 11, filamentDensity: 1.24, filamentDiameter: 1.75 };
  new FilamentAssessment(expenses.db).observe(job, [roll], 1000);
  return { db: expenses.db, job, roll, telemetry: new FilamentTelemetry(expenses.db), debits: new SpoolDebits(expenses.db, spoolman), spoolman };
}

test('Anycubic extracts only fresh counter and active slot reports without printer commands', () => {
  const d = new AnycubicDriver({ id: 'p', name: 'simulated', type: 'anycubic', host: 'unused' }, {});
  const report = (type, data) => d.onMessage(`a/${type}/report`, Buffer.from(JSON.stringify({ type, action: 'query', data })));
  report('multiColorBox', { multi_color_box: [{ loaded_slot: 1, slots: [] }] });
  report('info', { state: 'printing', project: { filename: 'part.gcode', state: 'printing', supplies_usage: 123, progress: 4 } });
  assert.equal(d.state.job.filamentTelemetry.lengthMm, 123);
  assert.equal(d.state.job.filamentTelemetry.slot, 1);
  const timestamp = d.state.job.filamentTelemetry.observedAt;
  report('fan', { fan_speed_pct: 50 });
  assert.equal(d.state.job.filamentTelemetry.observedAt, timestamp);
  report('info', { state: 'printing', project: { filename: 'part.gcode', state: 'printing', progress: 5 } });
  assert.equal(d.state.job.filamentTelemetry, null);
});

test('telemetry preserves gaps and changes without silently attributing intervals', (t) => {
  const { job, roll, telemetry } = fixture(t);
  const take = (at, lengthMm, slot, age = 0, rolls = [roll]) => telemetry.observe(job, { source: 'anycubic.supplies_usage', observedAt: at, lengthMm, slot, slotObservedAt: at - age }, rolls);
  take(1000, 10, 0); take(3000, 20, 0); take(5000, 30, 1); take(7000, 40, 0); take(9000, 50, 0);
  take(30000, 80, 0); take(32000, 2, 0); take(34000, 5, 0, 9000); take(36000, 8, 0, 0, [{ ...roll, id: 'replacement' }]);
  const result = telemetry.get(job.id);
  assert.equal(result.verified, false);
  assert.equal(result.candidates[0].lengthMm, 20);
  assert.ok(result.candidates[0].estimatedGrams > 0);
  assert.equal(result.unassignedMm, 66);
  assert.equal(result.latest.reason, 'roll_changed');
  assert.equal(result.interruptions, 6);
  telemetry.observe(job, { source: 'anycubic.supplies_usage', observedAt: 36000, lengthMm: 100, slot: 0, slotObservedAt: 36000 }, [roll]);
  assert.equal(telemetry.get(job.id).latest.totalMm, 8);
});

test('remote timeout stays uncertain, requires human review and never retries itself', async (t) => {
  let calls = 0;
  const spoolman = { url: new URL('http://spoolman:8000'), useWeight: async () => { calls++; if (calls === 1) throw new Error('timeout after remote write'); } };
  const { job, debits, db } = fixture(t, spoolman);
  assert.throws(() => debits.prepare(job, { spoolId: 11, grams: 12, reason: 'weighed', confirmed: true }, 'operator'), /Confirm/);
  const input = { spoolId: 11, grams: 12, reason: 'weighed before and after', soleWriter: true, confirmed: true };
  debits.prepare(job, input, 'operator');
  assert.throws(() => debits.prepare(job, input, 'operator'), /already/);
  assert.equal((await debits.send(job, 11, 'operator'))[0].status, 'uncertain');
  await assert.rejects(debits.send(job, 11, 'operator'), /not ready/);
  assert.equal(calls, 1);
  assert.throws(() => debits.resolve(job.id, 11, { resolution: 'not_applied', reason: '' }, 'operator'), /evidence/);
  debits.resolve(job.id, 11, { resolution: 'not_applied', reason: 'checked actual spool balance' }, 'operator');
  assert.equal(calls, 1, 'review does not send');
  assert.equal((await debits.send(job, 11, 'operator'))[0].status, 'applied');
  await assert.rejects(debits.send(job, 11, 'operator'), /not ready/);
  assert.equal(calls, 2);
  assert.deepEqual(db.prepare('SELECT action FROM spool_debit_events ORDER BY id').all().map((r) => r.action), ['prepared', 'sending', 'uncertain', 'resolved_not_applied', 'sending', 'applied']);
});

test('an interrupted sending state becomes uncertain on restart and source changes are blocked', async (t) => {
  const { job, debits, db, spoolman } = fixture(t);
  debits.prepare(job, { spoolId: 11, grams: 5, reason: 'measured', soleWriter: true, confirmed: true }, 'op');
  spoolman.url = new URL('http://different:8000');
  await assert.rejects(debits.send(job, 11, 'op'), /instance changed/);
  db.prepare("UPDATE spool_debits SET status = 'sending' WHERE job_id = ?").run(job.id);
  const restarted = new SpoolDebits(db, spoolman);
  assert.equal(restarted.list(job.id)[0].status, 'uncertain');
  await assert.rejects(restarted.send(job, 11, 'op'), /not ready/);
});

test('Spoolman debit sends weight once and requires the expected spool response', async () => {
  const calls = [];
  const adapter = new Spoolman('http://spoolman', async (url, options) => { calls.push({ url, ...options }); return { ok: true, json: async () => ({ id: 11 }) }; });
  await adapter.useWeight(11, 12.5);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].method, 'PUT');
  assert.deepEqual(JSON.parse(calls[0].body), { use_weight: 12.5 });
  await assert.rejects(new Spoolman('http://spoolman', async () => ({ ok: true, json: async () => ({ id: 12 }) })).useWeight(11, 12.5), /Invalid Spoolman response/);
});

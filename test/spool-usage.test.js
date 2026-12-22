const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
const { FilamentAssessment } = require('../lib/filament-assessment');
const { SpoolDebits } = require('../lib/spool-debits');
const { AutoUsage } = require('../lib/auto-usage');
const { routeClaims } = require('../lib/permissions');

function fixture(t, spoolman = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spool-usage-'));
  const { db } = new ExpenseStore(dir);
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const sent = [];
  const client = { url: new URL('http://spoolman'), spool: async (id) => ({ id }), useWeight: async (id, g) => { sent.push([id, g]); }, ...spoolman };
  const review = new FilamentAssessment(db);
  const job = { id: 'j', printerId: 'p', startedAt: 1000, outcome: 'completed', filament: [{ slot: 1, grams: 12 }, { slot: 0, grams: 3.1 }, { slot: 2, grams: 0 }] };
  const roll = (slot, spoolmanId) => ({ id: 'r' + slot, printerId: 'p', slot, installedAt: 900, spoolmanId });
  review.observe(job, [roll(0, 7), roll(1, 5)], 1000);
  return { review, job, sent, debits: new SpoolDebits(db, client) };
}

test('only completed prints with every used slot linked are suggested', (t) => {
  const { review, job } = fixture(t);
  assert.deepEqual(review.usage(job), [{ spoolId: 5, grams: 12 }, { spoolId: 7, grams: 3.1 }]);
  for (const outcome of ['failed', 'cancelled', 'printing', 'unknown']) assert.equal(review.usage({ ...job, outcome }), null);
  assert.equal(review.usage({ ...job, filament: [...job.filament, { slot: 3, grams: 1 }] }), null);
  assert.equal(review.usage({ ...job, filament: [{ slot: null, grams: 5 }] }), null);
  assert.equal(review.usage({ ...job, id: 'no-snapshot' }), null);
});

test('one confirmation records every spool once, and only what was shown', async (t) => {
  const { review, job, sent, debits } = fixture(t);
  const usage = review.usage(job);
  await assert.rejects(debits.confirm(job, usage, { spools: [{ spoolId: 5, grams: 1 }], soleWriter: true }, 'op'), { status: 409 });
  await assert.rejects(debits.confirm(job, usage, { spools: usage }, 'op'), /no other integration/);
  const both = await Promise.allSettled([1, 2].map(() => debits.confirm(job, usage, { spools: usage, soleWriter: true }, 'op')));
  assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
  assert.deepEqual(sent, [[5, 12], [7, 3.1]]);
  assert.ok(debits.list(job.id).every((debit) => debit.status === 'applied'));
  assert.deepEqual(debits.pending(job.id, usage), []);
});

test('an outage or a deleted spool leaves nothing recorded', async (t) => {
  let error = new Error('offline');
  const { review, job, sent, debits } = fixture(t, { spool: async (id) => { if (id === 7) throw error; return { id }; } });
  const spools = review.usage(job);
  const confirm = () => debits.confirm(job, spools, { spools, soleWriter: true }, 'op');
  await assert.rejects(confirm(), /unavailable/);
  error = Object.assign(new Error('gone'), { status: 404 });
  await assert.rejects(confirm(), /#7 no longer exists/);
  assert.deepEqual([sent, debits.list(job.id)], [[], []]);
});

test('recording usage needs the reconcile permission', () => {
  for (const method of ['GET', 'POST']) assert.deepEqual(routeClaims(method, ['spool-usage']), ['inventory:reconcile']);
});

test('a completed print is recorded once, without a person', async (t) => {
  const { review, job, sent, debits } = fixture(t);
  let recorded = 0;
  const auto = new AutoUsage({ debits, usage: (j) => review.usage(j), recorded: () => recorded++, log: () => {} });
  // Not sure of the slots, the result or the entry: left for a person.
  for (const other of [{}, { slotsKnown: true, outcome: 'cancelled' }, { slotsKnown: true, outcome: 'failed' }, { slotsKnown: true, manual: true }])
    await auto.finished({ ...job, ...other });
  assert.deepEqual(sent, []);
  const done = { ...job, slotsKnown: true };
  await Promise.all([auto.finished(done), auto.finished(done)]);
  await auto.finished(done);
  assert.deepEqual(sent, [[5, 12], [7, 3.1]]);
  assert.equal(recorded, 1);
});

test('an outage is retried later, but an unconfirmed send never is', async (t) => {
  let online = false, sends = 0;
  const { review, job, debits } = fixture(t, {
    spool: async (id) => { if (!online) throw new Error('offline'); return { id }; },
    useWeight: async () => { sends++; throw new Error('timeout'); },
  });
  const auto = new AutoUsage({ debits, usage: (j) => review.usage(j), log: () => {} });
  await auto.finished({ ...job, slotsKnown: true });
  assert.deepEqual(debits.list(job.id), []);
  online = true;
  await auto.retry();
  assert.deepEqual(debits.list(job.id).map((debit) => debit.status), ['uncertain', 'uncertain']);
  await auto.retry();
  assert.equal(sends, 2);
});

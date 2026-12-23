// Closing the cost of a print once: what's charged, to whom, and what stops it.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
const { PrintRequests } = require('../lib/print-requests');
const { RequestCosts } = require('../lib/request-costs');
const { Attempts } = require('../lib/attempts');
const { Closings } = require('../lib/closings');

const partner = (id) => ['ana', 'bia', 'caio'].includes(id);
const admin = { id: 'admin', role: 'admin' };

// A request of ana's, printed with the given grams from rolls 1 and 2 (R$ 90/kg).
async function setup(t, { weights = [10], energy = null, outcome = 'completed' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'closings-'));
  const store = new ExpenseStore(dir), { db } = store;
  t.after(() => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const spools = [1, 2].map((id) => ({ id, price: 90, initial_weight: 1000, remaining_weight: 800, filament: { name: `Roll ${id}`, material: 'PLA' } }));
  const requests = new PrintRequests(db, () => null);
  const costs = new RequestCosts(db, requests, { url: 'http://spoolman', list: async () => spools, currency: async () => 'BRL' });
  const debits = { list: (job) => db.prepare('SELECT spool_id AS spoolId, grams, status, reason FROM spool_debits WHERE job_id = ?').all(job) };
  const lines = weights.map((grams, slot) => ({ grams, slot, spool: { spoolmanId: slot + 1, localId: `r${slot}` } }));
  const attempts = new Attempts(db, { requests, debits, assessment: { get: () => ({ available: true, lines, slots: [] }) }, telemetry: { get: () => ({ candidates: [] }) } });
  const closings = new Closings(store, { attempts, costs, debits, name: (id) => id });
  const file = Buffer.from(`; filament_type = ${weights.map(() => 'PLA').join(';')}\n; filament used [g] = ${weights.join(', ')}\n; estimated printing time = 1h\n`);
  const { id } = requests.create({ id: 'ana', role: 'member' }, { title: 'Part', fileName: 'part.gcode', file });
  const cents = weights.reduce((sum, grams) => sum + grams * 9, 0) + (energy ? Number(energy.kwh) * Number(energy.tariff) * 100 : 0);
  const body = { decision: 'approved', reason: '', version: 1, cost: { colors: weights.map((_, index) => ({ index, roll: `spoolman:${index + 1}` })), energy, expectedCents: Math.round(cents) } };
  requests.decide(id, admin, body, await costs.prepare(id, body, []));
  const job = { id: 'j', printerId: 'p', file: 'part.gcode', outcome: 'printing', startedAt: 1, slotsKnown: true };
  attempts.opened(job, { name: job.file });
  attempts.link(job, { to: 'request', request: id, version: 1, reason: 'Known print', revision: attempts.ofJob('j').revision }, 'op', partner);
  const ended = { ...job, outcome, endedAt: 2 };
  attempts.sync(ended);
  return {
    store, db, id, attempts, closings, ended,
    debit: (spool, grams, status = 'applied') => db.prepare("INSERT INTO spool_debits VALUES ('j', ?, ?, ?, 'op', 1, 'x', 1, 'demo')").run(spool, grams, status),
    share: (spool, owners) => store.spools.save({ action: 'register', spool, grams: 1000, owners }, 'op', partner),
    close: (input = {}) => closings.close('j', { charge: true, otherCents: 0, revision: attempts.ofJob('j').revision, ...input }, 'admin', partner),
    count: (table) => db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get().n,
  };
}

test('a print is charged once, however often it is closed', async (t) => {
  const hub = await setup(t, { energy: { kwh: '0.5', tariff: '1' } });
  const now = hub.closings.preview('j');
  assert.deepEqual([now.blocks, now.otherCents, now.consumer, now.rolls[0].stock], [[], 140, 'ana', 'missing']);
  const revision = now.revision;
  assert.deepEqual(hub.close({ otherCents: 140, creditor: 'bia' }), { created: true });
  assert.deepEqual(hub.close({ otherCents: 140, creditor: 'bia', revision }), { created: false });
  assert.throws(() => hub.close({ otherCents: 100, creditor: 'bia', reason: 'Changed' }), { status: 409 });
  hub.attempts.sync(hub.ended);
  assert.equal(hub.count('expenses'), 1);
  assert.equal(hub.store.balance('ana'), 140);
  assert.deepEqual(hub.store.debts().transfers.map(({ from, to, cents }) => [from, to, cents]), [['ana', 'bia', 140]]);
  // Nothing about the print can change once it's closed; the charge itself can be reversed.
  assert.throws(() => hub.attempts.link(hub.ended, { to: 'user', user: 'bia', reason: 'Other owner', revision: hub.attempts.ofJob('j').revision }, 'op', partner), { status: 409 });
  assert.throws(() => hub.db.exec("UPDATE attempt_closings SET reason = 'x'"), /does not change/);
  const { expenseId } = hub.closings.get('j');
  const [expense] = hub.store.shared.history(null, (id) => id, [expenseId]);
  assert.equal(expense.description, `Print: ${expense.printed}`);
  assert.ok(expense.printed);
  hub.store.record({ requestId: 'reversal-0000000001', userId: 'ana', kind: 'reversal', originalId: `expense:${expenseId}`, description: 'Wrong' }, 'admin', partner);
  assert.equal(hub.store.balance('ana'), 0);
  assert.equal(hub.closings.preview('j').closed.charged, true);
});

test('shared rolls are owed to their owners and only the rest at the approved price', async (t) => {
  const hub = await setup(t, { weights: [100, 10] });
  hub.share(1, [{ id: 'bia', paid: 5000 }, { id: 'caio', paid: 5000 }]);
  assert.deepEqual(hub.closings.preview('j').blocks, ['missing']);
  assert.throws(() => hub.close({ otherCents: 90, creditor: 'bia' }), { status: 409 });
  hub.debit(1, 100);
  assert.equal(hub.closings.preview('j').otherCents, 90);
  hub.close({ otherCents: 90, creditor: 'bia' });
  // 100 g at R$ 0,10 split between both owners, plus R$ 0,90 to bia.
  assert.equal(hub.store.balance('ana'), 1090);
  assert.equal(hub.count('spool_usage'), 2);
  const [final] = hub.closings.ofRequest(hub.id);
  assert.deepEqual([final.state, final.sharedCents, final.otherCents, final.sharedGrams], ['closed', 1000, 90, 100]);
  // The older button on the Spools page finds it already done.
  hub.store.spools.save({ action: 'close', spool: 1, job: 'j' }, 'op', partner);
  assert.equal(hub.count('spool_usage'), 2);
});

test('a failure halfway leaves nothing behind', async (t) => {
  const hub = await setup(t, { weights: [100, 10] });
  for (const spool of [1, 2]) hub.share(spool, [{ id: 'bia', paid: 5000 }]);
  hub.debit(1, 100);
  hub.debit(2, 10);
  hub.db.exec('UPDATE spool_reserves SET remaining = 5000 WHERE spool = 2');
  assert.throws(() => hub.close(), /Insufficient/);
  assert.deepEqual([hub.count('spool_usage'), hub.count('spool_assignments'), hub.count('attempt_closings')], [0, 0, 0]);
  assert.equal(hub.db.prepare('SELECT remaining FROM spool_reserves WHERE spool = 1').get().remaining, 1000000);
});

test('an unknown or different debit has to be settled first', async (t) => {
  for (const [status, grams, block] of [['sending', 10, 'uncertain'], ['uncertain', 10, 'uncertain'], ['applied', 12, 'differs']]) {
    const hub = await setup(t);
    hub.debit(1, grams, status);
    assert.deepEqual(hub.closings.preview('j').blocks, [block]);
    assert.throws(() => hub.close({ otherCents: 90, creditor: 'bia' }), { status: 409 });
  }
});

test('failed prints and other amounts need a decision and its reason', async (t) => {
  const hub = await setup(t, { outcome: 'failed' });
  assert.deepEqual(hub.closings.preview('j').blocks, ['usage'], 'a failure is never reconciled by itself');
  hub.attempts.reconcile(hub.ended, { rolls: [{ roll: 'spool:1', grams: 4 }], reason: 'Weighed', revision: hub.attempts.ofJob('j').revision }, 'op');
  const now = hub.closings.preview('j');
  assert.deepEqual([now.decide, now.otherCents], [true, 36]);
  assert.throws(() => hub.close({ otherCents: 36, creditor: 'bia' }), /reason/);
  assert.throws(() => hub.close({ otherCents: 36, creditor: 'stranger', reason: 'Agreed' }), /paid/);
  assert.throws(() => hub.close({ otherCents: 36, creditor: 'bia', reason: 'Agreed', revision: 0 }), { status: 409 });
  hub.close({ otherCents: 36, creditor: 'bia', reason: 'Agreed' });
  assert.equal(hub.store.balance('ana'), 36);
});

test('closing without charging still takes the filament off the reserves', async (t) => {
  const hub = await setup(t, { weights: [100] });
  hub.share(1, [{ id: 'bia', paid: 7000 }, { id: 'caio', paid: 3000 }]);
  hub.debit(1, 100);
  assert.throws(() => hub.close({ charge: false }), /reason/);
  hub.close({ charge: false, reason: 'The printer was at fault' });
  assert.deepEqual(hub.db.prepare('SELECT remaining FROM spool_reserves ORDER BY owner').all().map((r) => r.remaining), [630000, 270000]);
  assert.deepEqual([hub.store.balance('ana'), hub.count('spool_charges')], [0, 0]);
  assert.equal(hub.store.spools.report(null, (id) => id).pending.length, 0);
  assert.equal(hub.closings.ofRequest(hub.id)[0].state, 'waived');
});

test('a shared roll goes to the person confirmed for the print without choosing again', async (t) => {
  const hub = await setup(t, { weights: [100] });
  hub.share(1, [{ id: 'bia', paid: 5000 }]);
  hub.debit(1, 100);
  assert.equal(hub.store.spools.report(null, (id) => id).pending[0].consumer, 'ana');
  hub.store.spools.save({ action: 'close', spool: 1, job: 'j' }, 'op', partner);
  assert.deepEqual({ ...hub.db.prepare('SELECT consumer, request, version FROM spool_assignments').get() }, { consumer: 'ana', request: hub.id, version: 1 });
  // An external print still needs someone to be chosen.
  hub.db.prepare("INSERT INTO spool_debits VALUES ('external', 1, 5, 'applied', 'op', 1, 'x', 1, 'demo')").run();
  assert.throws(() => hub.store.spools.save({ action: 'close', spool: 1, job: 'external' }, 'op', partner), /Select an approved request/);
});

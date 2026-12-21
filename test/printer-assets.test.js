const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'printer-assets-'));
  let store = new ExpenseStore(dir);
  t.after(() => {
    store.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const exists = (id) => ['a', 'b', 'c', 'd'].includes(id);
  const set = (printer, weights, revision = 0) =>
    store.assets.setOwners(
      { printer, revision, owners: Object.entries(weights).map(([id, w]) => ({ id, weight: String(w) })) },
      'admin',
      exists
    );
  const charge = (printer, paidBy, category = 'maintenance', extra = {}) =>
    store.assets.charge(
      {
        printer,
        paidBy,
        category,
        description: 'Service',
        totalCents: 10000,
        revision: 1,
        requestId: 'printer-expense-' + printer,
        ...extra,
      },
      'Printer ' + printer,
      'admin',
      exists
    );
  const report = (viewer) =>
    store.assets.report(
      ['1', '2', '3'].map((id) => ({ id, name: 'Printer ' + id })),
      viewer,
      (id) => id
    );
  return {
    store,
    set,
    charge,
    report,
    exists,
    reopen() {
      store.db.close();
      store = new ExpenseStore(dir);
      return store;
    },
  };
}

test('three printers have independent owners, costs, reimbursements and visibility', (t) => {
  const { store, set, charge, report, reopen } = setup(t);
  set('1', { a: 1, b: 1, c: 1, d: 1 });
  set('2', { a: 1 });
  set('3', { c: 1, d: 1 });
  const shares = (result) => result.expense.shares.map((s) => [s.userId, s.cents]);
  assert.deepEqual(shares(charge('1', 'a')), [
    ['a', 2500],
    ['b', 2500],
    ['c', 2500],
    ['d', 2500],
  ]);
  assert.deepEqual(shares(charge('2', 'a', 'part')), [['a', 10000]]);
  assert.deepEqual(
    store.debts().transfers,
    ['b', 'c', 'd'].map((from) => ({ from, to: 'a', cents: 2500 }))
  );
  assert.deepEqual(shares(charge('3', 'c', 'part')), [
    ['c', 5000],
    ['d', 5000],
  ]);
  assert.deepEqual(
    report('b').assets.map((a) => a.id),
    ['1']
  );
  assert.equal(report('b').costs.length, 1);
  assert.equal(report('a').costs.length, 5);
  assert.equal(store.statement('b')[0].kind, 'maintenance');
  assert.equal(store.statement('b')[0].description, 'Printer 1 · Service');
  assert.equal(store.balance('d'), 7500);
  const before = store.debts();
  assert.deepEqual(reopen().debts(), before);
  assert.equal(report(null).costs.length, 7);
  assert.equal(charge('3', 'c', 'part').created, false);
  assert.throws(() => charge('3', 'c'), /already used/);
});

test('external payer, unequal shares, ownership revision and per-member reversal preserve original costs', (t) => {
  const { store, set, charge, report, exists } = setup(t);
  set('3', { c: 7, d: 3 });
  const original = charge('3', 'b', 'part', { totalCents: 10001 }).expense;
  const receipts = store.ledger(['b'], {includeAdvances:true});
  assert.equal(receipts.length, 1);
  assert.equal(receipts[0].kind, 'advance');
  assert.equal(receipts[0].cents, 0);
  assert.equal(store.ledger([]).length, 2);
  assert.equal(store.ledger([], {offset:1,limit:1})[0].userId, 'd');
  assert.equal(store.shared.history('b', id => id, [receipts[0].id.slice(8)])[0].applied.length, 2);
  assert.deepEqual(store.debts().transfers, [
    { from: 'c', to: 'b', cents: 7001 },
    { from: 'd', to: 'b', cents: 3000 },
  ]);
  assert.equal(report('b').assets.length, 0);
  assert.equal(report('b').costs.length, 2);
  set('3', { a: 1 }, 1);
  assert.throws(() => set('3', { a: 1 }, 1), /changed/);
  assert.throws(() => charge('3', 'b', 'part', { requestId: 'stale-version-00001' }), /changed/);
  assert.equal(store.db.prepare('SELECT count(*) n FROM expenses').get().n, 1);
  assert.equal(charge('3', 'b', 'part', { totalCents: 10001 }).created, false);
  assert.equal(report('a').costs.length, 0);
  charge('3', 'a', 'maintenance', { revision: 2, requestId: 'future-cost-00001' });
  assert.equal(store.balance('a'), 10000);
  assert.equal(store.balance('c'), 7001);
  store.record(
    {
      requestId: 'reverse-cost-00001',
      userId: 'c',
      kind: 'reversal',
      description: 'Correction',
      originalId: 'expense:' + original.id,
    },
    'admin',
    exists
  );
  assert.equal(report('c').costs[0].reversed, 1);
  assert.deepEqual(store.debts().transfers, [{ from: 'd', to: 'b', cents: 3000 }]);
  store.record(
    {
      requestId: 'payment-cost-00001',
      userId: 'd',
      kind: 'payment',
      recipientId: 'b',
      description: 'Paid',
      cents: 3000,
    },
    'admin',
    exists
  );
  assert.deepEqual(store.debts().transfers, []);
});

test('reject unknown owners, empty or invalid shares and invalid charges', (t) => {
  const { store, set, charge } = setup(t);
  for (const weights of [{}, { a: 0 }, { a: -1 }, { x: 1 }]) assert.throws(() => set('1', weights));
  assert.throws(() => charge('1', 'a'));
  set('1', { a: 1 });
  assert.throws(() => charge('1', null));
  assert.throws(() => charge('1', 'x'));
  assert.throws(() => charge('1', 'a', 'filament'));
  assert.equal(store.statement('a').length, 0);
});

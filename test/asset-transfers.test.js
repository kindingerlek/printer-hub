const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'asset-transfers-'));
  let store = new ExpenseStore(dir);
  t.after(() => {
    store.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const exists = (id) => ['a', 'b', 'c', 'd'].includes(id);
  store.assets.setOwners(
    { printer: '1', revision: 0, owners: ['a', 'b', 'c', 'd'].map((id) => ({ id, weight: '1' })) },
    'admin',
    exists
  );
  const base = {
    action: 'transfer',
    id: 'transfer-00000001',
    kind: 'printer',
    asset: '1',
    revision: 1,
    seller: 'b',
    buyer: 'a',
    quantity: 10000,
    effective: '2025-01-31',
    mode: 'pending',
    cents: 100000,
  };
  const save = (overrides) => store.transfers.save({ ...base, ...overrides }, 'admin', exists, (id) => 'Printer ' + id);
  const report = (viewer = null) => store.transfers.report(viewer, (id) => id);
  const spool = (input) => store.spools.save({ spool: 1, ...input }, 'admin', exists);
  const use = (job, grams, consumer) => {
    store.db.prepare("INSERT INTO spool_debits VALUES (?,1,?,'applied','op',1,'ok',1,'demo')").run(job, grams);
    spool({ action: 'close', job, consumer });
  };
  return {
    store,
    exists,
    save,
    report,
    spool,
    use,
    reopen() {
      store.db.close();
      store = new ExpenseStore(dir);
      return store;
    },
  };
}

test('purchase preserves old four-way expenses, applies new shares, survives retry and restart', (t) => {
  const { store, exists, save, report, reopen } = setup(t);
  const cost = (revision) =>
    store.assets.charge(
      {
        printer: '1',
        revision,
        paidBy: 'a',
        description: 'Service',
        category: 'maintenance',
        totalCents: 40000,
        requestId: 'expense-request-000' + revision,
      },
      'Printer 1',
      'admin',
      exists
    ).expense;
  const prior = cost(1);
  save({});
  save({});
  assert.deepEqual(
    store.get(prior.id).shares.map((s) => s.cents),
    [10000, 10000, 10000, 10000]
  );
  assert.deepEqual(
    cost(2).shares.map((s) => [s.userId, s.cents]),
    [
      ['a', 20000],
      ['c', 10000],
      ['d', 10000],
    ]
  );
  assert.equal(report('c').events.length, 0);
  assert.equal(report('b').events.length, 1);
  assert.equal(report('b').history.length, 0);
  assert.equal(report().history.length, 2);
  const db = reopen();
  assert.equal(db.balance('a'), 130000);
  assert.equal(db.debts().transfers.find((r) => r.to === 'b')?.cents, 50000);
  assert.equal(db.statement('a').filter((r) => r.kind === 'transfer').length, 1);
  assert.throws(() => save({ cents: 9 }), /changed/);
});

test('installments preserve cents, clamp month ends, pay once, reopen on payment reversal', (t) => {
  const { store, save, report, exists } = setup(t);
  save({ mode: 'installments', count: 3 });
  const schedule = () => report().events[0].installments;
  assert.deepEqual(
    schedule().map((i) => [i.due, i.cents]),
    [
      ['2025-01-31', 33334],
      ['2025-02-28', 33333],
      ['2025-03-31', 33333],
    ]
  );
  assert.deepEqual(store.debts().transfers, [{ from: 'a', to: 'b', cents: 100000 }]);
  const pay = (number) => save({ action: 'pay', number });
  pay(1);
  pay(1);
  const details = () => store.statementDetails(store.ledger(['a']), 'a', id => id);
  const purchase = details().find(row => row.kind === 'transfer').detail.movement;
  assert.equal(purchase.buyerName, 'a');
  assert.equal(purchase.sellerName, 'b');
  assert.equal(purchase.installments.length, 3);
  assert.ok(purchase.installments[0].paidAt);
  assert.deepEqual(purchase.snapshot.map(p => p.id), ['a']);
  const paid = details().find(row => row.kind === 'payment');
  assert.equal(paid.detail.recipient, 'b');
  assert.equal(paid.detail.number, 1);
  assert.equal(paid.detail.transfer, purchase.id);
  assert.equal(paid.detail.due, '2025-01-31');
  assert.equal(store.balance('a'), 66666);
  store.record(
    {
      kind: 'reversal',
      userId: 'a',
      originalId: schedule()[0].entry,
      requestId: 'reverse-000000001',
      description: 'Correction',
    },
    'admin',
    exists
  );
  assert.ok(details().find(row => row.id === paid.id).detail.reversedAt);
  const reversal = details().find(row => row.kind === 'reversal').detail;
  assert.equal(reversal.id, paid.id);
  assert.equal(reversal.cents, -33334);
  assert.equal(reversal.description, paid.description);
  assert.equal(schedule()[0].paidAt, null);
  assert.equal(store.balance('a'), 100000);
  pay(1);
  pay(2);
  pay(3);
  assert.deepEqual(store.debts().transfers, []);
  assert.equal(store.balance('a'), 0);
});

test('cash sales, gifts and free transfers of partial stakes generate no outstanding balance', (t) => {
  const { store, save, report } = setup(t);
  save({ mode: 'paid', quantity: 5000 });
  assert.ok(report().events[0].installments[0].paidAt);
  assert.deepEqual(
    store.assets.current('1').owners.map((o) => o.weight),
    ['3', '1', '2', '2']
  );
  save({ mode: 'gift', id: 'transfer-00000002', revision: 2, cents: 0 });
  save({ mode: 'transfer', id: 'transfer-00000003', revision: 3, cents: 0, seller: 'a', buyer: 'b', quantity: 5000 });
  assert.equal(store.balance('a'), 0);
  assert.deepEqual(store.debts().transfers, []);
  assert.equal(report().events.length, 3);
});

test('reject invalid transfers atomically', (t) => {
  const { store, save, report } = setup(t);
  for (const change of [
    { quantity: 10001 },
    { quantity: 0 },
    { buyer: 'b' },
    { buyer: 'unknown' },
    { revision: 0 },
    { mode: 'gift' },
    { mode: 'installments', count: 0 },
    { effective: '2025-02-29' },
    { effective: '9999-01-01' },
  ])
    assert.throws(() => save(change));
  assert.equal(report().events.length, 0);
  assert.equal(store.assets.current('1').revision, 1);
  assert.deepEqual(store.debts().transfers, []);
});

test('reserves transfer to new and existing owners without repricing usage or creating material', (t) => {
  const { store, save, spool, use, report } = setup(t);
  spool({
    action: 'register',
    grams: 1000,
    owners: [
      { id: 'a', paid: 5000 },
      { id: 'b', paid: 5000 },
    ],
  });
  use('before', 100, 'b');
  const sale = { kind: 'spool', quantity: 250000, buyer: 'c', revision: 0, cents: 500 };
  assert.throws(() => save({ ...sale, quantity: 401000 }), /Insufficient/);
  save(sale);
  save(sale);
  assert.deepEqual(
    report()
      .events[0].snapshot.map((o) => o.mg)
      .sort((a, b) => a - b),
    [150000, 250000, 500000]
  );
  use('after', 100, 'd');
  assert.deepEqual(
    store.spools
      .report(null, (id) => id)
      .usage.filter((r) => r.job === 'after')
      .map((r) => [r.owner, r.mg, r.cents]),
    [
      ['a', 50000, 500],
      ['b', 25000, 250],
      ['c', 25000, 250],
    ]
  );
  save({
    ...sale,
    revision: 1,
    id: 'transfer-00000002',
    seller: 'c',
    buyer: 'a',
    quantity: 225000,
    mode: 'gift',
    cents: 0,
  });
  use('last', 800, 'd');
  assert.equal(
    store.spools.report(null, (id) => id).reserves.reduce((sum, r) => sum + r.remaining, 0),
    0
  );
  assert.equal(store.balance('d'), 9000);
  assert.equal(store.balance('c'), 500);
  assert.equal(
    store.spools.report(null, (id) => id).usage.reduce((sum, r) => sum + r.cents, 0),
    10000
  );
});

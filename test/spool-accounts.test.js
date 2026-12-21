const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');

function setup(t, contributions = [5000, 5000], grams = 1000) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reserves-'));
  let store = new ExpenseStore(dir);
  t.after(() => {
    store.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const save = (input) =>
    store.spools.save({ spool: 1, ...input }, 'operator', (id) => ['a', 'b', 'c', 'd'].includes(id));
  const register = { action: 'register', grams, owners: contributions.map((paid, i) => ({ id: 'abc'[i], paid })) };
  save(register);
  const debit = (job, weight, status = 'applied', spool = 1) =>
    store.db
      .prepare("INSERT INTO spool_debits VALUES (?,?,?,?,'op',1,'confirmed',1,'demo')")
      .run(job, spool, weight, status);
  const use = (job, weight, consumer) => {
    debit(job, weight);
    save({ action: 'close', job, consumer });
  };
  const report = (viewer = null) => store.spools.report(viewer, (id) => id);
  return {
    store,
    save,
    debit,
    use,
    report,
    register,
    reopen() {
      store.db.close();
      store = new ExpenseStore(dir);
      return store;
    },
  };
}

test('shared kilogram keeps personal reserves and original debts across restart and net settlement', (t) => {
  const { use, report, save, reopen } = setup(t);
  use('first', 100, 'a');
  use('second', 50, 'b');
  use('third', 500, 'c');
  const store = reopen();
  save({ action: 'close', job: 'third', consumer: 'c' });
  assert.deepEqual(
    report().reserves.map((r) => r.remaining),
    [150000, 200000]
  );
  assert.deepEqual(
    report().totals.map((r) => [r.consumer, r.mg, r.cents]),
    [
      ['a', 100000, 1000],
      ['b', 50000, 500],
      ['c', 500000, 5000],
    ]
  );
  assert.deepEqual(
    report('a').usage.map((r) => r.owner),
    ['a', 'a']
  );
  assert.equal(report('c').reserves.length, 0);
  assert.equal(store.balance('a'), 0);
  assert.equal(store.balance('c'), 5000);
  assert.deepEqual(
    store.statement('c').map((r) => r.cents),
    [2500, 2500]
  );
  assert.deepEqual(store.debts().transfers, [
    { from: 'c', to: 'a', cents: 2500 },
    { from: 'c', to: 'b', cents: 2500 },
  ]);
  store.create(
    {
      requestId: 'expense-request-0001',
      description: 'Part',
      paidBy: 'b',
      totalCents: 2000,
      members: [{ id: 'a', weight: '1' }],
    },
    'operator',
    () => true
  );
  assert.deepEqual(store.debts().transfers, [
    { from: 'c', to: 'a', cents: 500 },
    { from: 'c', to: 'b', cents: 4500 },
  ]);
  assert.equal(report('c').usage.length, 2);
  use('over', 200, 'a');
  assert.equal(store.balance('a'), 2500);
  assert.deepEqual(
    report().reserves.map((r) => r.remaining),
    [0, 150000]
  );
});

test('unequal contributions, capped redistribution and rollback on shortage', (t) => {
  const { use, report, store } = setup(t, [7000, 3000]);
  use('a1', 600, 'a');
  use('c1', 100, 'c');
  assert.deepEqual(
    report('c').usage.map((r) => r.mg),
    [70000, 30000]
  );
  use('c2', 100, 'c');
  assert.deepEqual(
    report().reserves.map((r) => r.remaining),
    [0, 200000]
  );
  assert.throws(() => use('bad', 201, 'c'), /Insufficient/);
  assert.equal(report().pending[0].consumer, null);
  assert.equal(store.balance('c'), 2000);
});

test('approved request determines consumer across spools, pending debits cannot be charged', (t) => {
  const { store, save, report, debit, register } = setup(t);
  store.db
    .prepare("INSERT INTO print_requests VALUES ('r','c','Part','','approved','p','hash',?,1,1,1,'operator',1,'ok')")
    .run(Buffer.from('file'));
  save({ ...register, spool: 2 });
  debit('j', 100, 'prepared');
  const close = { action: 'close', job: 'j', request: 'r', version: 1 };
  assert.throws(() => save(close), /confirmed/);
  store.db.exec("UPDATE spool_debits SET status='applied'");
  debit('j', 50, 'applied', 2);
  assert.throws(() => save({ ...close, version: 2 }), /approved/);
  assert.throws(() => save({ ...close, consumer: 'a' }), /approved/);
  assert.equal(report().requests[0].ownerName, 'c');
  assert.equal(report('a').requests.length, 0);
  save(close);
  assert.equal(report().pending[0].consumer, 'c');
  assert.throws(() => save({ action: 'close', job: 'j', spool: 2, consumer: 'b' }), /assigned/);
  save({ action: 'close', job: 'j', spool: 2 });
  const rows = store.statementDetails(store.ledger(['c']), 'c', id => id);
  assert.equal(rows.reduce((total,row) => total + row.detail.mg,0), 150000);
  assert.ok(rows.every(row => row.detail.job === 'j' && row.detail.request === 'r' && ['a','b'].includes(row.detail.owner)));
  const jobs = [{ id:'j', outcome:'completed', printSeconds:3700 }];
  assert.deepEqual(store.printStats('c', jobs), {prints:1,completed:1,seconds:3700,missingTime:0,mg:150000,cents:1500});
  assert.equal(store.printStats('operator', jobs).prints, 0);
  assert.equal(store.printStats('c', []).missingTime, 1);
  assert.equal(store.balance('c'), 1500);
  assert.equal(report().pending.length, 0);
});

test('small fractions conserve cost and duplicate ownership is rejected', (t) => {
  const { save, use, store } = setup(t, [1], 3);
  assert.throws(
    () =>
      save({
        action: 'register',
        spool: 2,
        grams: 1,
        owners: [
          { id: 'a', paid: 1 },
          { id: 'a', paid: 2 },
        ],
      }),
    /unique/
  );
  for (let i = 0; i < 3; i++) use(String(i), 1, 'b');
  assert.equal(store.balance('b'), 1);
});

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-shared-'));
  let store = new ExpenseStore(dir);
  t.after(() => {
    store.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  const partners = ['a', 'b', 'c'].map((id) => ({ id, username: id }));
  const printers = [{ id: 'p', name: 'Printer' }];
  const base = {
    requestId: 'shared-expense-000001',
    description: 'Repair',
    paidBy: 'a',
    categoryId: 'other',
    members: partners.map(({ id }) => ({ id, weight: '1' })),
    totalCents: 10000,
  };
  const save = (input) => store.shared.create({ ...base, ...input }, 'operator', partners, printers);
  const options = () => store.shared.options(partners, printers);
  return {
    store,
    save,
    options,
    printers,
    reopen: () => {
      store.db.close();
      store = new ExpenseStore(dir);
      return store;
    },
  };
}

test('category scope, removal and ownership changes preserve the audited printer split', (t) => {
  const { store, save, printers, reopen } = setup(t);
  const owners = [
    { id: 'a', weight: '1' },
    { id: 'b', weight: '1' },
  ];
  store.assets.setOwners({ printer: 'p', revision: 0, owners }, 'admin', () => true);
  assert.ok(store.shared.hasAssets('a'));
  const category = store.shared.category({ action: 'create', name: 'Calibration', scopes: ['printer', 'spool'] });
  assert.throws(() => save({ categoryId: category.id }), /category/);
  const input = {
    categoryId: category.id,
    kind: 'printer',
    asset: 'p',
    revision: 1,
    members: [
      { id: 'a', weight: '7' },
      { id: 'b', weight: '3' },
    ],
  };
  assert.throws(() => save(input), /Explain/);
  assert.throws(() => save({ ...input, revision: 0 }), /changed/);
  input.reason = 'Special agreement';
  const { expense } = save(input);
  assert.deepEqual(store.debts().transfers, [{ from: 'b', to: 'a', cents: 3000 }]);
  store.assets.setOwners({ printer: 'p', revision: 1, owners: [owners[1]] }, 'admin', () => true);
  assert.equal(store.shared.hasAssets('a'), false);
  store.shared.category({ action: 'remove', id: category.id });
  const db = reopen();
  assert.equal(save(input).created, false);
  assert.throws(() => save({ ...input, requestId: 'shared-expense-000002', revision: 2 }), /category/);
  assert.equal(
    db.shared.categories().some((c) => c.id === category.id),
    false
  );
  const history = db.shared.history(null, (id) => id)[0];
  assert.equal(history.actor, 'operator');
  assert.equal(history.reason, input.reason);
  assert.equal(history.category, 'Calibration');
  assert.deepEqual(
    history.suggested.map((m) => m.weight),
    ['1', '1']
  );
  assert.deepEqual(
    history.applied.map((m) => m.cents),
    [7000, 3000]
  );
  assert.equal(db.shared.history('c', (id) => id).length, 0);
  assert.equal(db.shared.history('b', (id) => id)[0].applied.length, 1);
  assert.equal(db.assets.report(printers, null, (id) => id).costs[0].category, 'Calibration');
  assert.match(db.statement('b')[0].description, /Calibration/);
  db.record(
    {
      requestId: 'reverse-shared-000001',
      kind: 'reversal',
      description: 'Correction',
      userId: 'b',
      originalId: 'expense:' + expense.id,
    },
    'admin',
    () => true
  );
  assert.equal(db.shared.history('b', (id) => id)[0].applied[0].reversed, 1);
});

test('spool defaults to current ownership independently of consumption and supports remaining weight', (t) => {
  const { store, save, options } = setup(t);
  store.spools.save(
    {
      action: 'register',
      spool: 1,
      grams: 1000,
      owners: [
        { id: 'a', paid: 5000 },
        { id: 'b', paid: 5000 },
      ],
    },
    'admin',
    () => true
  );
  store.db.prepare("INSERT INTO spool_debits VALUES ('job',1,250,'applied','op',1,'ok',1,'demo')").run();
  store.spools.save({ action: 'close', job: 'job', spool: 1, consumer: 'a' }, 'admin', () => true);
  store.transfers.save(
    {
      action: 'transfer',
      id: 'transfer-00000001',
      kind: 'spool',
      asset: '1',
      revision: 0,
      seller: 'b',
      buyer: 'c',
      quantity: 500000,
      effective: '2025-01-01',
      mode: 'gift',
      cents: 0,
    },
    'admin',
    () => true
  );
  const spool = options().assets.find((a) => a.kind === 'spool');
  const body = { kind: 'spool', asset: '1', totalCents: 3000, members: spool.ownership };
  assert.deepEqual(
    save(body).expense.shares.map((s) => [s.userId, s.cents]),
    [
      ['a', 1500],
      ['c', 1500],
    ]
  );
  const second = { ...body, criterion: 'remaining', requestId: 'shared-expense-000002', members: spool.remaining };
  assert.throws(() => save({ ...second, suggested: spool.ownership }), /changed/);
  assert.deepEqual(
    save(second).expense.shares.map((s) => s.cents),
    [1000, 2000]
  );
  assert.equal(
    store.spools.report(null, (id) => id).reserves.reduce((sum, r) => sum + r.remaining, 0),
    750000
  );
});

test('unassigned costs default to equal partner weights and enforce partner-only allocation', (t) => {
  const { save } = setup(t);
  assert.throws(() => save({ paidBy: 'outsider' }), /partners/);
  assert.throws(() => save({ categoryId: undefined }), /category/);
  assert.throws(() => save({ members: [{ id: 'outsider', weight: '1' }], reason: 'Test' }), /Unknown member/);
  assert.throws(() => save({ asset: 'p' }), /target/);
  assert.throws(() => save({ members: [{ id: 'c', weight: '1' }] }), /Explain/);
  assert.deepEqual(
    save({ members: ['a', 'b', 'c'].map((id) => ({ id, weight: '50' })) }).expense.shares.map((s) => s.cents),
    [3334, 3333, 3333]
  );
});

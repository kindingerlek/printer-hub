const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');

test('expense and frozen shares survive reopening; invalid members leave no partial record', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'expenses-'));
  let store;
  try {
    store = new ExpenseStore(dir);
    const body = { requestId: 'expense-request-0001', description: ' Electricity ', totalCents: 1001, members: [{ id: 'a', weight: '1' }, { id: 'b', weight: '1' }] };
    assert.throws(() => store.create(body, 'admin', (id) => id === 'a'), /Unknown member/);
    assert.deepEqual(store.statement('a'), []);
    const result = store.create(body, 'admin', () => true);
    store.db.close();
    store = new ExpenseStore(dir);
    assert.equal(store.get(result.expense.id).description, 'Electricity');
    assert.equal(store.statement('a')[0].cents, 501);
    assert.equal(store.statement('b')[0].cents, 500);
    assert.equal(store.create(body, 'admin', () => true).created, false);
  } finally {
    store?.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('payments and reversals preserve original entries and cannot be duplicated', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ledger-'));
  const store = new ExpenseStore(dir);
  try {
    const expense = store.create({ requestId: 'expense-request-0001', description: 'Filament', totalCents: 1001, members: [{ id: 'a', weight: '1' }, { id: 'b', weight: '1' }] }, 'admin', () => true).expense;
    const payment = { requestId: 'payment-request-0001', userId: 'a', kind: 'payment', cents: 300, description: 'Payment' };
    assert.equal(store.record(payment, 'admin', () => true).created, true);
    assert.equal(store.record(payment, 'admin', () => true).created, false);
    assert.equal(store.balance('a'), 201);
    const reversal = { requestId: 'reversal-request-001', userId: 'a', kind: 'reversal', originalId: `expense:${expense.id}`, description: 'Correction' };
    store.record(reversal, 'admin', () => true);
    assert.equal(store.record(reversal, 'admin', () => true).created, false);
    assert.throws(() => store.record({ ...reversal, requestId: 'reversal-request-002' }, 'admin', () => true), /already reversed/);
    assert.equal(store.balance('a'), -300);
    assert.equal(store.balance('b'), 500);
    assert.equal(store.statement('a').length, 3);
    assert.equal(store.statement('b').length, 1);
  } finally { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

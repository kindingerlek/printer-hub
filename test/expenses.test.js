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

test('member debts use the payer, recorded recipients and reversals, excluding unknown parties', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'member-debts-'));
  const store = new ExpenseStore(dir);
  try {
    const exists = () => true;
    const expense = store.create({ requestId: 'expense-request-0001', description: 'Shared', totalCents: 2000, paidBy: 'b', members: [{ id: 'a', weight: '1' }, { id: 'b', weight: '1' }] }, 'admin', exists).expense;
    store.create({ requestId: 'expense-request-0002', description: 'Old', totalCents: 10, members: [{ id: 'a', weight: '1' }] }, 'admin', exists);
    store.record({ requestId: 'payment-request-0001', userId: 'a', recipientId: 'b', kind: 'payment', cents: 300, description: 'Paid' }, 'admin', exists);
    store.record({ requestId: 'payment-request-0002', userId: 'a', kind: 'payment', cents: 50, description: 'Old payment' }, 'admin', exists);
    assert.deepEqual(store.debts(), { transfers: [{ from: 'a', to: 'b', cents: 700 }], missingExpenses: 1, missingPayments: 1 });
    const missing = store.missingParties();
    const oldExpense = missing.find((entry) => entry.kind === 'expense');
    const oldPayment = missing.find((entry) => entry.kind === 'payment');
    assert.throws(() => store.assignParty({ kind: 'payment', id: oldPayment.id, memberId: 'a' }, 'admin', exists), /must differ/);
    store.assignParty({ kind: 'expense', id: oldExpense.id, memberId: 'b' }, 'admin', exists);
    store.assignParty({ kind: 'payment', id: oldPayment.id, memberId: 'b' }, 'admin', exists);
    assert.throws(() => store.assignParty({ kind: 'payment', id: oldPayment.id, memberId: 'b' }, 'admin', exists), /no longer/);
    assert.deepEqual(store.debts(), { transfers: [{ from: 'a', to: 'b', cents: 660 }], missingExpenses: 0, missingPayments: 0 });
    store.record({ requestId: 'reversal-request-001', userId: 'a', kind: 'reversal', originalId: `expense:${expense.id}`, description: 'Correction' }, 'admin', exists);
    assert.deepEqual(store.debts().transfers, [{ from: 'b', to: 'a', cents: 340 }]);
    assert.throws(() => store.record({ requestId: 'payment-request-0003', userId: 'a', recipientId: 'a', kind: 'payment', cents: 10, description: 'Invalid' }, 'admin', exists), /recipient/);
  } finally { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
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

test('statement pages are bounded, ordered and scoped to one member', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'statement-pages-'));
  const store = new ExpenseStore(dir);
  try {
    for (let i = 0; i < 23; i++) store.record({ requestId: `payment-request-${String(i).padStart(4, '0')}`, userId: 'a', kind: 'payment', cents: i + 1, description: `Payment ${i}` }, 'admin', () => true);
    store.record({ requestId: 'payment-request-other', userId: 'b', kind: 'payment', cents: 99, description: 'Other member' }, 'admin', () => true);
    const first = store.statement('a', 0, 10);
    const second = store.statement('a', 10, 10);
    const third = store.statement('a', 20, 10);
    assert.equal(first.length, 10);
    assert.equal(second.length, 10);
    assert.equal(third.length, 3);
    assert.equal(new Set([...first, ...second, ...third].map((entry) => entry.id)).size, 23);
    assert.ok([...first, ...second, ...third].every((entry) => entry.description !== 'Other member'));
  } finally { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

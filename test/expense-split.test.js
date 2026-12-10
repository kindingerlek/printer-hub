const test = require('node:test');
const assert = require('node:assert/strict');
const { splitExpense } = require('../lib/expense-split');

test('equal shares conserve cents and resolve ties by member ID, independent of input order', () => {
  const members = ['d', 'b', 'a', 'c'].map((id) => ({ id, weight: '1' }));
  const result = splitExpense(1001, members);
  assert.deepEqual(Object.fromEntries(result.map((s) => [s.id, s.cents])), { d: 250, b: 250, a: 251, c: 250 });
  assert.equal(result.reduce((sum, s) => sum + s.cents, 0), 1001);
});

test('proportional decimal weights assign residual cents to the largest remainders', () => {
  assert.deepEqual(splitExpense(101, [
    { id: 'a', weight: '0.1' }, { id: 'b', weight: '0.2' }, { id: 'c', weight: '0.7' },
  ]), [{ id: 'a', cents: 10 }, { id: 'b', cents: 20 }, { id: 'c', cents: 71 }]);
  assert.deepEqual(splitExpense(0, [{ id: 'a', weight: '0.000000001' }]), [{ id: 'a', cents: 0 }]);
});

test('large values retain exact cents', () => {
  const total = Number.MAX_SAFE_INTEGER;
  const shares = splitExpense(total, [{ id: 'a', weight: '1' }, { id: 'b', weight: '1' }]);
  assert.equal(shares[0].cents, 4503599627370496);
  assert.equal(shares[1].cents, 4503599627370495);
});

test('rejects invalid totals, weights and duplicate IDs', () => {
  for (const total of [-1, 1.5, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => splitExpense(total, [{ id: 'a', weight: '1' }]));
  for (const weight of ['0', '-1', '1e2', '0.0000000001', 1, '']) assert.throws(() => splitExpense(10, [{ id: 'a', weight }]));
  assert.throws(() => splitExpense(10, []));
  assert.throws(() => splitExpense(10, [{ id: 'a', weight: '1' }, { id: 'a', weight: '2' }]));
});

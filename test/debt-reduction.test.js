const test = require('node:test');
const assert = require('node:assert/strict');
const { reduceDebts } = require('../lib/debt-reduction');

test('nets reciprocal and indirect debts while preserving member balances', () => {
  const debts = [{ from: 'a', to: 'b', cents: 1000 }, { from: 'b', to: 'c', cents: 500 }, { from: 'c', to: 'a', cents: 2000 }];
  assert.deepEqual(reduceDebts(debts), [{ from: 'c', to: 'a', cents: 1000 }, { from: 'c', to: 'b', cents: 500 }]);
  assert.deepEqual(reduceDebts([...debts].reverse()), reduceDebts(debts));
});

test('eliminates equal cycles and reciprocal debts and rejects invalid amounts', () => {
  assert.deepEqual(reduceDebts([{ from: 'a', to: 'b', cents: 500 }, { from: 'b', to: 'c', cents: 500 }, { from: 'c', to: 'a', cents: 500 }]), []);
  assert.deepEqual(reduceDebts([{ from: 'a', to: 'b', cents: 100 }, { from: 'b', to: 'a', cents: 100 }]), []);
  assert.throws(() => reduceDebts([{ from: 'a', to: 'b', cents: -1 }]));
});

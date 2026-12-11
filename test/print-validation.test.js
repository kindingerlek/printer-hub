const { test } = require('node:test');
const assert = require('node:assert/strict');
const { materialMatches, validatePrint, shortagesFor, validateBalance } = require('../lib/print-validation');

test('print validation requires known colors, ready slots and compatible registered rolls', () => {
  const options = { colors: [{ index: 0, material: 'PLA' }], slots: [{ index: 0, ready: true, type: 'PLA High Speed', roll: { material: 'PLA+' } }] };
  assert.equal(materialMatches('PLA', 'PLA+'), true);
  assert.equal(materialMatches('PLA', 'PETG'), false);
  assert.equal(materialMatches('unknown', 'unknown'), false);
  assert.throws(() => validatePrint({ colors: [], slots: [] }, {}), /Cannot determine/);
  assert.throws(() => validatePrint(options, {}), /Pick a filament/);
  assert.throws(() => validatePrint({ ...options, slots: [{ ...options.slots[0], roll: null }] }, { 0: 0 }), /No roll/);
  assert.throws(() => validatePrint({ ...options, slots: [{ ...options.slots[0], ready: false }] }, { 0: 0 }), /empty/);
  assert.throws(() => validatePrint({ ...options, slots: [{ ...options.slots[0], roll: { material: 'PETG' } }] }, { 0: 0 }), /does not match/);
  assert.throws(() => validatePrint({ ...options, slots: [{ ...options.slots[0], type: 'PETG' }] }, { 0: 0 }), /printer reports/);
  assert.doesNotThrow(() => validatePrint(options, { 0: 0 }));
});

test('one roll cannot be used in two slots but multiple colors can use the same slot', () => {
  const options = { colors: [{ index: 0, material: 'PLA' }, { index: 1, material: 'PLA' }], slots: [
    { index: 0, ready: true, type: 'PLA', roll: { material: 'PLA', spoolmanId: 10 } },
    { index: 1, ready: true, type: 'PLA', roll: { material: 'PLA', spoolmanId: 10 } },
  ] };
  assert.throws(() => validatePrint(options, { 0: 0, 1: 1 }), /more than one slot/);
  assert.doesNotThrow(() => validatePrint(options, { 0: 0, 1: 0 }));
});

test('archived or deleted Spoolman rolls cannot be used to start a print', () => {
  const base = { colors: [{ index: 0, material: 'PLA' }], slots: [{ index: 0, ready: true, type: 'PLA', roll: { material: 'PLA', spoolmanId: 1, spoolmanMissing: true } }] };
  assert.throws(() => validatePrint(base, { 0: 0 }), /no longer available/);
  base.slots[0].roll.spoolmanMissing = false;
  base.slots[0].roll.spoolmanArchived = true;
  assert.throws(() => validatePrint(base, { 0: 0 }), /no longer available/);
});


test('single filament shortages block printing even when confirmed', () => {
  const options = { colors: [{ index: 0, material: 'PLA', grams: 12 }], slots: [{ index: 0, roll: { id: 'a', remainingGrams: 11 } }] };
  const shortages = shortagesFor(options, { 0: 0 });
  assert.deepEqual(shortages, [{ slot: 0, rollId: 'a', requiredGrams: 12, remainingGrams: 11 }]);
  assert.throws(() => validateBalance(options, { 0: 0 }, shortages), /does not have enough/);
  const twoColors = { ...options, colors: [{ index: 0, grams: 8 }, { index: 1, grams: 4 }] };
  assert.throws(() => validateBalance(twoColors, { 0: 0, 1: 0 }, shortagesFor(twoColors, { 0: 0, 1: 0 })), /does not have enough/);
  options.slots[0].roll.remainingGrams = 12;
  assert.doesNotThrow(() => validateBalance(options, { 0: 0 }, []));
});

test('multi-filament shortages require confirmation of current aggregate weights and balances', () => {
  const options = { colors: [{ index: 0, grams: 8 }, { index: 1, grams: 5 }, { index: 2, grams: 1 }], slots: [
    { index: 0, roll: { id: 'a', remainingGrams: 12 } }, { index: 1, roll: { id: 'b', remainingGrams: 10 } },
  ] };
  const mapping = { 0: 0, 1: 0, 2: 1 };
  const shortages = shortagesFor(options, mapping);
  assert.deepEqual(shortages, [{ slot: 0, rollId: 'a', requiredGrams: 13, remainingGrams: 12 }]);
  assert.throws(() => validateBalance(options, mapping, []), /Review and confirm/);
  assert.doesNotThrow(() => validateBalance(options, mapping, shortages));
  options.slots[0].roll.remainingGrams = 11;
  assert.throws(() => validateBalance(options, mapping, shortages), /Review and confirm/);
  options.slots[0].roll.remainingGrams = null;
  assert.deepEqual(shortagesFor(options, mapping), []);
});

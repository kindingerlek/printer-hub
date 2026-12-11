// Validate the requested mapping against both printer slots and Hub roll records.
function materialFamily(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase();
  const match = /^(PLA|PETG|ABS|ASA|TPU|TPE|PVA|HIPS|NYLON|PA|PC|PCTG|PP)(?=$|[\s+_-])/.exec(normalized);
  return match ? match[1] : null;
}
function materialMatches(a, b) {
  const left = materialFamily(a), right = materialFamily(b);
  return !!left && left === right;
}
function validatePrint(options, mapping) {
  if (!Array.isArray(options.colors) || !options.colors.length) throw new Error('Cannot determine the model filament and colors');
  const usedRolls = new Map();
  for (const color of options.colors) {
    if (!materialFamily(color.material)) throw new Error(`Cannot determine the material for color ${color.index + 1}`);
    const requested = mapping?.[color.index];
    if (requested === '' || requested == null || !Number.isInteger(Number(requested))) throw new Error(`Pick a filament slot for color ${color.index + 1}`);
    const slot = options.slots.find((item) => item.index === Number(requested));
    if (!slot || !slot.ready) throw new Error(`Slot ${Number(requested) + 1} is empty or unavailable`);
    if (!slot.roll) throw new Error(`No roll is registered for slot ${slot.index + 1}`);
    if (slot.roll.spoolmanMissing || slot.roll.spoolmanArchived) throw new Error('The selected Spoolman roll is no longer available. Choose another roll.');
    if (slot.roll.spoolmanId) {
      const previous = usedRolls.get(slot.roll.spoolmanId);
      if (previous != null && previous !== slot.index) throw new Error('A roll cannot be assigned to more than one slot');
      usedRolls.set(slot.roll.spoolmanId, slot.index);
    }
    if (!materialMatches(color.material, slot.roll.material)) throw new Error(`The roll in slot ${slot.index + 1} does not match ${color.material}`);
    if (materialFamily(slot.type) && !materialMatches(color.material, slot.type)) throw new Error(`The printer reports an incompatible material in slot ${slot.index + 1}`);
  }
}
// Sum slicer estimates per selected slot. Unknown weights are not treated as zero.
function rollRequirements(options, mapping) {
  const groups = new Map();
  for (const color of options.colors || []) {
    const value = mapping?.[color.index];
    if (value == null || value === '') continue;
    const slot = options.slots.find((entry) => entry.index === Number(value));
    if (!slot?.roll) continue;
    const group = groups.get(slot.index) || { slot: slot.index, rollId: slot.roll.id, requiredGrams: 0, remainingGrams: slot.roll.remainingGrams, weightUnknown: false };
    if (Number.isFinite(color.grams) && color.grams > 0) group.requiredGrams += color.grams;
    else group.weightUnknown = true;
    groups.set(slot.index, group);
  }
  return [...groups.values()].map((group) => ({ ...group, requiredGrams: Math.round(group.requiredGrams * 1e6) / 1e6 }));
}
function shortagesFor(options, mapping) {
  return rollRequirements(options, mapping).filter((item) => Number.isFinite(item.remainingGrams) && item.remainingGrams >= 0 && item.requiredGrams > item.remainingGrams + 1e-9)
    .map(({ slot, rollId, requiredGrams, remainingGrams }) => ({ slot, rollId, requiredGrams, remainingGrams }));
}
function validateBalance(options, mapping, confirmedShortages) {
  const shortages = shortagesFor(options, mapping);
  if (!shortages.length) return;
  if (rollRequirements(options, mapping).length === 1) throw new Error('The selected roll does not have enough filament for this print.');
  const exact = Array.isArray(confirmedShortages) && shortages.length === confirmedShortages.length && shortages.every((shortage) => confirmedShortages.some((item) => item && item.slot === shortage.slot && item.rollId === shortage.rollId && item.requiredGrams === shortage.requiredGrams && item.remainingGrams === shortage.remainingGrams));
  if (!exact) throw new Error('Filament balance is insufficient or has changed. Review and confirm the shortages.');
}
module.exports = { materialFamily, materialMatches, validatePrint, rollRequirements, shortagesFor, validateBalance };

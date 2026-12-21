// Split whole cents by positive decimal weights using the largest-remainder
// method. Decimal strings and BigInt keep rounding independent of floats.
function splitExpense(totalCents, members) {
  if (!Number.isSafeInteger(totalCents) || totalCents < 0) throw new Error('Total must be a non-negative integer number of cents');
  if (!Array.isArray(members) || members.length === 0) throw new Error('At least one member is required');
  const ids = new Set();
  const parsed = members.map(({ id, weight } = {}) => {
    if (typeof id !== 'string' || !id || ids.has(id)) throw new Error('Member IDs must be unique non-empty strings');
    ids.add(id);
    // Limit precision and size to make resource use predictable for API callers.
    if (typeof weight !== 'string' || !/^\d{1,18}(?:\.\d{1,9})?$/.test(weight)) throw new Error('Weight must be a positive decimal string');
    const [whole, fraction = ''] = weight.split('.');
    const units = BigInt(whole + fraction.padEnd(9, '0'));
    if (units === 0n) throw new Error('Weight must be positive');
    return { id, units };
  });
  const totalWeight = parsed.reduce((sum, member) => sum + member.units, 0n);
  const cents = BigInt(totalCents);
  const shares = parsed.map(({ id, units }) => {
    const numerator = cents * units;
    return { id, amount: numerator / totalWeight, remainder: numerator % totalWeight };
  });
  let remaining = cents - shares.reduce((sum, share) => sum + share.amount, 0n);
  const ranked = [...shares].sort((a, b) => a.remainder === b.remainder
    ? (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
    : (a.remainder > b.remainder ? -1 : 1));
  for (const share of ranked) {
    if (remaining === 0n) break;
    share.amount++;
    remaining--;
  }
  return shares.map(({ id, amount }) => ({ id, cents: Number(amount) }));
}

if (typeof module !== 'undefined' && module.exports) module.exports = { splitExpense };
if (typeof window !== 'undefined') window.splitExpense = splitExpense;

// Scaling every weight by the same factor leaves the allocation unchanged.
function sameAllocation(left, right) {
  if (left.length !== right.length || !left.length) return false;
  const units = value => {
    const [whole, fraction=''] = String(value).split('.');
    return BigInt(whole+fraction.padEnd(9,'0'));
  };
  const weights = new Map(right.map(m=>[m.id,units(m.weight)]));
  const first = weights.get(left[0].id);
  return !!first && left.every(m=>weights.has(m.id) && units(m.weight)*first === weights.get(m.id)*units(left[0].weight));
}
if (typeof module !== 'undefined' && module.exports) module.exports.sameAllocation = sameAllocation;
if (typeof window !== 'undefined') window.sameAllocation = sameAllocation;

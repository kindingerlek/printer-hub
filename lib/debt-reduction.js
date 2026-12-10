// Net all directed obligations, then settle debtors and creditors in stable
// ID order. The resulting transfers preserve every member's net balance.
function reduceDebts(obligations) {
  const balances = new Map();
  const add = (id, delta) => balances.set(id, (balances.get(id) || 0n) + delta);
  for (const { from, to, cents } of obligations) {
    if (typeof from !== 'string' || !from || typeof to !== 'string' || !to || !Number.isSafeInteger(cents) || cents < 0) throw new Error('Invalid obligation');
    if (from === to || cents === 0) continue;
    add(from, -BigInt(cents));
    add(to, BigInt(cents));
  }
  const compare = (a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  const debtors = [], creditors = [];
  for (const [id, balance] of balances) {
    if (balance < 0n) debtors.push({ id, amount: -balance });
    if (balance > 0n) creditors.push({ id, amount: balance });
  }
  debtors.sort(compare); creditors.sort(compare);
  const transfers = [];
  let debtor = 0, creditor = 0;
  while (debtor < debtors.length && creditor < creditors.length) {
    const d = debtors[debtor], c = creditors[creditor];
    const amount = d.amount < c.amount ? d.amount : c.amount;
    if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Transfer exceeds supported range');
    transfers.push({ from: d.id, to: c.id, cents: Number(amount) });
    d.amount -= amount; c.amount -= amount;
    if (d.amount === 0n) debtor++;
    if (c.amount === 0n) creditor++;
  }
  return transfers;
}

module.exports = { reduceDebts };

// What a print is expected to cost, and what it cost in the end. Pure: the
// approval page and the server get the same result from the same values. Values
// are decimal text in BRL, kept exact as fractions; only totals become cents.

// Still open between the partners, so nothing here charges anyone by itself:
// 'decide' leaves failed and cancelled prints to a person, and no part of a
// print goes to the maintenance fund.
const POLICY = Object.freeze({ failed: 'decide', cancelled: 'decide', maintenanceFund: null });

const PER_KILO = '1000'; // a price typed by hand is per kg

// A non-negative number as plain decimal text, or null.
function decimalText(value) {
  if (typeof value === 'number') value = Number.isFinite(value) ? (/e/.test(String(value)) ? value.toFixed(12) : String(value)) : '';
  return typeof value === 'string' && /^\d{1,12}(\.\d{1,20})?$/.test(value) ? value : null;
}
function fraction(text) {
  const [whole, part = ''] = text.split('.');
  return { n: BigInt(whole + part), d: 10n ** BigInt(part.length) };
}
const isZero = (text) => fraction(text).n === 0n;
const add = (a, b) => ({ n: a.n * b.d + b.n * a.d, d: a.d * b.d });
const compare = (a, b) => (a.n * b.d === b.n * a.d ? 0 : a.n * b.d > b.n * a.d ? 1 : -1);
const sum = (parts) => parts.reduce(add, { n: 0n, d: 1n });
function asText({ n, d }) {
  const digits = String((n * 10n ** 6n * 2n + d) / (2n * d)).padStart(7, '0');
  return `${digits.slice(0, -6)}.${digits.slice(-6)}`.replace(/\.?0+$/, '');
}

const materialCents = (grams, { price, netGrams }) => {
  if (isZero(price)) return { n: 0n, d: 1n };
  const [g, p, w] = [grams, price, netGrams].map(fraction);
  return { n: g.n * p.n * w.d * 100n, d: g.d * p.d * w.n };
};
const energyCents = (kwh, tariff) => {
  const [k, t] = [kwh, tariff].map(fraction);
  return { n: k.n * t.n * 100n, d: k.d * t.d };
};

// Rounds the total half up, then gives each line whole cents that add up to it:
// the largest remainders take the cents left over, earlier lines first.
function settle(parts) {
  const total = sum(parts);
  const cents = (2n * total.n + total.d) / (2n * total.d);
  const shares = parts.map(({ n, d }, index) => ({ index, cents: n / d, rest: { n: n % d, d } }));
  let left = cents - shares.reduce((all, share) => all + share.cents, 0n);
  for (const share of [...shares].sort((a, b) => compare(b.rest, a.rest) || a.index - b.index)) {
    if (left <= 0n) break;
    share.cents++;
    left--;
  }
  return { total: Number(cents), cents: shares.map((share) => Number(share.cents)) };
}
// Fills in `cents` where the exact value is known. The total needs them all.
function withCents(entries) {
  const known = entries.filter((entry) => entry.exact);
  const { total, cents } = settle(known.map((entry) => entry.exact));
  known.forEach((entry, index) => { entry.line.cents = cents[index]; });
  return { totalCents: known.length === entries.length ? total : null, knownCents: total };
}

// Price per gram of a Spoolman roll: its own price over its initial net weight,
// else the catalog's price over the catalog's net weight. Never a mix of both.
function rollPrice(spool, currency) {
  const filament = spool.filament || {};
  const evidence = {
    spoolPrice: decimalText(spool.price), spoolNetGrams: decimalText(spool.initial_weight),
    catalogPrice: decimalText(filament.price), catalogNetGrams: decimalText(filament.weight), currency: currency || null,
  };
  const pick = (source, price, weight) => {
    if (price == null) return null;
    const netGrams = weight != null && !isZero(weight) ? weight : null;
    return netGrams || isZero(price) ? { price, netGrams, source, missing: null } : null;
  };
  const found = pick('spool', evidence.spoolPrice, evidence.spoolNetGrams) || pick('catalog', evidence.catalogPrice, evidence.catalogNetGrams);
  if (found && currency === 'BRL') return { ...found, evidence };
  return { price: null, netGrams: null, source: null, missing: found ? 'currency' : 'no-price', evidence };
}

// `choices` has, by color index, the roll picked and the price typed for it.
// A typed price only counts where the roll has none that can be used.
function buildForecast({ colors, choices = {}, energy = null }) {
  const entries = colors.map((color) => {
    const { roll = null, manualPrice = null } = choices[color.index] || {};
    const grams = color.grams > 0 ? decimalText(color.grams) : null;
    const typed = decimalText(manualPrice);
    let price = roll?.pricing || { price: null, netGrams: null, source: null, missing: 'no-roll', evidence: null };
    if (price.price == null && typed != null) price = { ...price, price: typed, netGrams: PER_KILO, source: 'manual', missing: null };
    const line = {
      colorIndex: color.index, material: color.material || null, color: color.color || null, grams,
      roll: roll && { spoolmanId: roll.spoolmanId ?? null, rollId: roll.rollId ?? null, name: roll.name || null },
      price: price.price, netGrams: price.netGrams, source: price.source, evidence: price.evidence || null,
      missing: price.missing || (grams == null ? 'no-weight' : null), cents: null,
    };
    return { line, exact: line.missing ? null : materialCents(grams, line) };
  });
  const used = energy && { kwh: decimalText(energy.kwh), tariff: decimalText(energy.tariff), source: energy.source, cents: null };
  if (used) entries.push({ line: used, exact: used.kwh != null && used.tariff != null ? energyCents(used.kwh, used.tariff) : null });
  const totals = withCents(entries);
  return {
    currency: 'BRL', status: totals.totalCents == null ? 'pending' : 'complete', ...totals,
    lines: entries.slice(0, colors.length).map((entry) => entry.line), energy: used,
  };
}

// A Spoolman roll keeps its number; `rollId` changes each time it's loaded.
const sameRoll = (approved, used) =>
  approved?.spoolmanId != null && used.spoolmanId != null
    ? approved.spoolmanId === used.spoolmanId
    : approved?.rollId != null && approved.rollId === used.rollId;

// The final cost at the approved prices. `consumption` has one entry per roll
// and, when known, color. Without a measured `energyKwh` the approved one counts.
// Anything the approval doesn't cover stays without a value, with the reason:
// status 'pending' lacks a value, 'needs-decision' waits for a person's choice.
function composeFinal({ approved, consumption = [], energyKwh = null, outcome = 'completed' }) {
  const reasons = [];
  let decide = false;
  const note = (code, more = {}) => reasons.push({ code, ...more });
  const plan = approved?.lines || [];
  if (!approved) note('no-forecast');
  if (outcome !== 'completed') {
    decide = POLICY[outcome] === 'decide' || !Object.hasOwn(POLICY, outcome);
    note('not-completed', { outcome });
  }
  // Amounts are compared by color, or by roll when a color isn't known.
  const byColor = consumption.every((used) => used.colorIndex != null);
  const groups = new Map();
  const group = (line) => {
    const key = byColor || !line.roll ? `color:${line.colorIndex}` : `roll:${line.roll.spoolmanId ?? line.roll.rollId}`;
    if (!groups.has(key)) groups.set(key, { colors: [], planned: [], used: [] });
    return groups.get(key);
  };
  for (const line of plan) {
    const entry = group(line);
    entry.colors.push(line.colorIndex);
    entry.planned.push(line);
  }
  const entries = consumption.map((used) => {
    const grams = decimalText(used.grams);
    const roll = { spoolmanId: used.spoolmanId ?? null, rollId: used.rollId ?? null };
    const colorIndex = used.colorIndex ?? null;
    const about = { colorIndex, roll };
    const line = { kind: 'material', colorIndex, roll, grams, price: null, netGrams: null, source: null, missing: null, cents: null };
    const match = colorIndex != null
      ? plan.find((entry) => entry.colorIndex === colorIndex)
      : plan.find((entry) => sameRoll(entry.roll, roll)) || (plan.length === 1 && !plan[0].roll ? plan[0] : null);
    if (match) group(match).used.push(line);
    if (!approved) line.missing = 'no-forecast';
    else if (!match) line.missing = colorIndex != null ? 'other-color' : 'other-roll';
    else if (match.roll && !sameRoll(match.roll, roll)) line.missing = 'other-roll';
    else if (match.price == null) line.missing = 'missing-price';
    else Object.assign(line, { price: match.price, netGrams: match.netGrams, source: match.source });
    if (['other-color', 'other-roll'].includes(line.missing)) decide = true;
    if (!line.missing && grams == null) line.missing = 'missing-weight';
    if (line.missing && approved) note(line.missing, { ...about, approvedRoll: match?.roll || null });
    return { line, exact: line.missing ? null : materialCents(grams, line) };
  });
  if (approved && !consumption.length) note('no-consumption');
  const planned = approved?.energy || null;
  const measured = energyKwh == null ? null : decimalText(energyKwh);
  if (energyKwh != null && measured == null) throw new Error('Invalid energy');
  if (planned || (measured != null && !isZero(measured))) {
    const line = { kind: 'energy', kwh: measured ?? planned.kwh, tariff: planned?.tariff ?? null, source: measured == null ? 'forecast' : 'measured', missing: null, cents: null };
    if (line.tariff == null) {
      line.missing = 'missing-tariff';
      note('missing-tariff');
    }
    entries.push({ line, exact: line.missing ? null : energyCents(line.kwh, line.tariff) });
  }
  const totals = withCents(entries);
  const lines = entries.map((entry) => entry.line);

  const cents = (list) => (list.every((line) => line.cents != null) ? list.reduce((all, line) => all + line.cents, 0) : null);
  const difference = (now, before) => (now == null || before == null ? null : now - before);
  const grams = (list) => (list.every((line) => line.grams != null) ? sum(list.map((line) => fraction(line.grams))) : null);
  if (consumption.length)
    for (const { colors, planned: before, used } of groups.values()) {
      const [was, is] = [grams(before), grams(used)];
      const change = was && is ? compare(is, was) : 0;
      if (used.length && !change) continue;
      note(!used.length ? 'not-used' : change > 0 ? 'more-grams' : 'fewer-grams', {
        colors, approvedGrams: was && asText(was), grams: is && asText(is), cents: difference(cents(used), cents(before)),
      });
    }
  const energy = lines.find((line) => line.kind === 'energy');
  if (energy && planned && compare(fraction(energy.kwh), fraction(planned.kwh)))
    note('energy', { approvedKwh: planned.kwh, kwh: energy.kwh, cents: difference(energy.cents, planned.cents) });
  const complete = !!approved && !!consumption.length && totals.totalCents != null;
  return {
    currency: 'BRL', status: decide ? 'needs-decision' : complete ? 'complete' : 'pending', lines,
    // Only a complete, undisputed cost has a total that can be charged.
    totalCents: complete && !decide ? totals.totalCents : null, knownCents: totals.knownCents,
    forecastCents: approved?.totalCents ?? null,
    differenceCents: complete && !decide ? difference(totals.totalCents, approved.totalCents) : null, reasons,
  };
}

module.exports = { POLICY, PER_KILO, decimalText, rollPrice, buildForecast, composeFinal };

import { search } from '../components/SearchPicker';
import i18n from '../i18n';
import { filamentName, type InventorySpool } from './SpoolDialog';
import type { Report } from './SpoolsPage';

export type Usage = Report['usage'][number];
export type Column = 'date' | 'spool' | 'print' | 'consumer' | 'owner' | 'grams' | 'cost' | 'charge';
export type Grouping = 'consumer' | 'spool';
export type Period = 'all' | '7' | '30' | 'month' | 'year';
export type ChargeView = {
  query: string;
  spool: string;
  consumer: string;
  owner: string;
  period: Period;
  sort: Column;
  desc: boolean;
  offset: number;
  by: Grouping;
};
export type Charge = Usage & { roll: string; title: string; charge: number };

export const columns: [Column, string][] = [
  ['date', 'Date'],
  ['spool', 'Spool'],
  ['print', 'Print'],
  ['consumer', 'Consumer'],
  ['owner', 'Reserve owner'],
  ['grams', 'Weight'],
  ['cost', 'Material cost'],
  ['charge', 'Original charge'],
];
export const numeric: Column[] = ['grams', 'cost', 'charge'];
export const periods: Record<Period, string> = {
  all: 'All time',
  7: 'Last 7 days',
  30: 'Last 30 days',
  month: 'This month',
  year: 'This year',
};
export const everyCharge: ChargeView = {
  query: '',
  spool: '',
  consumer: '',
  owner: '',
  period: 'all',
  sort: 'date',
  desc: true,
  offset: 0,
  by: 'consumer',
};
function since(period: Period, now: number) {
  const day = new Date(now);
  if (period === 'all') return 0;
  if (period === 'month') return new Date(day.getFullYear(), day.getMonth(), 1).getTime();
  if (period === 'year') return new Date(day.getFullYear(), 0, 1).getTime();
  return now - Number(period) * 86400000;
}

export function describeCharges(usage: Usage[], rolls: InventorySpool[]): Charge[] {
  const names = new Map(rolls.map((s) => [s.id, filamentName(s.filament)]));
  return usage.map((r) => ({
    ...r,
    roll: names.get(r.spool) ?? '',
    title: r.print ? r.print.title || i18n.t('Print removed from the log') : i18n.t('Someone else’s print'),
    charge: r.owner === r.consumer ? 0 : r.cents, // nobody owes for their own filament
  }));
}

export function findCharges(rows: Charge[], view: ChargeView, now = Date.now()): Charge[] {
  const from = since(view.period, now);
  const value = (r: Charge): string | number =>
    ({
      date: r.created,
      spool: r.roll,
      print: r.title,
      consumer: r.consumerName,
      owner: r.ownerName,
      grams: r.mg,
      cost: r.cents,
      charge: r.charge,
    })[view.sort];
  const compare = (a: Charge, b: Charge) => {
    const x = value(a),
      y = value(b);
    const order =
      typeof x === 'number' ? x - (y as number) : x.localeCompare(y as string, i18n.language, { numeric: true });
    return order || (view.sort === 'spool' ? a.spool - b.spool : 0);
  };
  return search(
    rows.filter(
      (r) =>
        r.created >= from &&
        (!view.spool || String(r.spool) === view.spool) &&
        (!view.consumer || r.consumer === view.consumer) &&
        (!view.owner || r.owner === view.owner)
    ),
    view.query,
    (r) => [`#${r.spool}`, r.roll, r.title, r.print?.file, r.print?.printer, r.consumerName, r.ownerName].join(' ')
  ).sort((a, b) => (view.desc ? -1 : 1) * compare(a, b) || b.created - a.created);
}

export type Group = {
  key: string;
  first: Charge; // names the person or the spool
  prints: number;
  mg: number;
  own: number; // from the consumer's own reserve
  cents: number;
  charge: number;
  free: number; // prints closed without charging
  allFree: boolean;
};

// Adds up the charges of each person or spool, the biggest use first.
export function groupCharges(rows: Charge[], by: Grouping): Group[] {
  const groups = new Map<string, Charge[]>();
  for (const r of rows) {
    const key = String(r[by]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(r);
  }
  return Array.from(groups, ([key, list]) => {
    const sum = (value: (r: Charge) => number) => list.reduce((total, r) => total + value(r), 0);
    const free = list.filter((r) => r.free);
    return {
      key,
      first: list[0],
      prints: new Set(list.map((r) => r.job)).size,
      mg: sum((r) => r.mg),
      own: sum((r) => (r.owner === r.consumer ? r.mg : 0)),
      cents: sum((r) => r.cents),
      charge: sum((r) => r.charge),
      free: new Set(free.map((r) => r.job)).size,
      allFree: free.length === list.length,
    };
  }).sort((a, b) => b.mg - a.mg);
}

// What the amounts of a row add up.
export type Sum = 'person' | 'spool' | 'both' | 'list';
const sums: Record<Sum, string> = {
  person: 'this person’s prints',
  spool: 'the prints made with this spool',
  both: 'this person’s prints with this spool',
  list: 'every print in the list',
};
export const costHint = (sum: Sum) => i18n.t('Spent on filament hint', { prints: i18n.t(sums[sum]) });
export const chargeHint = (sum: Sum, onlyOwn = false) =>
  onlyOwn ? i18n.t('Only own filament hint') : i18n.t('Charged for filament hint', { prints: i18n.t(sums[sum]) });

export const grams = (mg: number) => (mg / 1000).toLocaleString(i18n.language) + ' g';

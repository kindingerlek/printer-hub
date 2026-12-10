export interface Job {
  id: string;
  item: string;
  file: string;
  printerId: string;
  printerName: string;
  startedAt: number;
  outcome: string;
  quantity: number;
  quantitySet?: boolean;
  manual?: boolean;
  endReason?: string;
  progress?: number;
  printSeconds?: number;
  grams?: number | null;
  filament?: Filament[];
  filamentPlan?: Filament[];
}
interface Filament {
  slot?: number | null;
  grams: number;
}
export interface JobPrinter {
  id: string;
  name: string;
  online: boolean;
  status: string;
  job?: { progress?: number };
}
export interface ItemTotal {
  item: string;
  printers: Set<string>;
  items: number;
  plates: number;
  seconds: number;
  grams: number;
  failed: number;
  last: Job | null;
  quantities: Set<number>;
}
export function periodStart(period: string, now = new Date()): number {
  if (period === 'today') return new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (period === 'month') return new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  if (period === 'year') return new Date(now.getFullYear(), 0, 1).getTime();
  return /^\d+$/.test(period) ? now.getTime() - Number(period) * 86400000 : 0;
}
export function filterJobs(jobs: Job[], period: string, printer: string, search: string): Job[] {
  const since = periodStart(period),
    query = search.trim().toLowerCase();
  return jobs.filter(
    (job) =>
      job.startedAt >= since &&
      (!printer || job.printerId === printer) &&
      (!query || job.item.toLowerCase().includes(query) || job.file.toLowerCase().includes(query))
  );
}
export function summarizeJobs(jobs: Job[]) {
  const groups = new Map<string, ItemTotal>();
  for (const job of jobs) {
    const key = job.item.toLowerCase();
    const group = groups.get(key) || {
      item: job.item,
      printers: new Set<string>(),
      items: 0,
      plates: 0,
      seconds: 0,
      grams: 0,
      failed: 0,
      last: null,
      quantities: new Set<number>(),
    };
    if (['completed', 'failed', 'cancelled'].includes(job.outcome)) group.printers.add(job.printerName);
    if (job.outcome === 'completed') {
      group.items += job.quantity;
      group.plates++;
      group.seconds += job.printSeconds || 0;
      group.grams += job.grams || 0;
      group.quantities.add(job.quantity);
      if (!group.last || job.startedAt > group.last.startedAt) group.last = job;
    } else if (job.outcome === 'failed' || job.outcome === 'cancelled') {
      group.failed++;
      group.seconds += job.printSeconds || 0;
      group.grams += job.grams || 0;
    }
    groups.set(key, group);
  }
  const completed = jobs.filter((job) => job.outcome === 'completed');
  const failed = jobs.filter((job) => job.outcome === 'failed' || job.outcome === 'cancelled').length;
  return {
    rows: [...groups.values()]
      .filter((group) => group.plates || group.failed)
      .sort((a, b) => b.items - a.items || b.plates - a.plates),
    items: completed.reduce((sum, job) => sum + job.quantity, 0),
    plates: completed.length,
    seconds: jobs.reduce((sum, job) => sum + (job.outcome === 'printing' ? 0 : job.printSeconds || 0), 0),
    rate: completed.length + failed ? `${Math.round((completed.length / (completed.length + failed)) * 100)}%` : '—',
  };
}
export const hours = (seconds: number) =>
  `${(seconds / 3600).toLocaleString(undefined, { maximumFractionDigits: 1 })}h`;
export function duration(seconds: number) {
  const value = Math.max(0, Math.round(seconds)),
    h = Math.floor(value / 3600),
    m = Math.floor((value % 3600) / 60);
  return h ? `${h}h ${m}m` : `${m}m`;
}

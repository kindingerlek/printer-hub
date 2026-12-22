import i18n from '../i18n';

export type Status = 'overdue' | 'today' | 'upcoming' | 'ended';
export interface Plan {
  id: string;
  revision: number;
  printer: string;
  printerName: string;
  title: string;
  notes: string;
  rrule: string | null;
  mode: 'fixed' | 'completion';
  dueDate: string | null;
  hoursEvery: number | null;
  dueHours: number | null;
  notifyAt: string;
  remindDays: number[];
  remindHours: number[];
  recipients: string[] | null;
  recipientNames: string[];
  status: Status;
  daysLeft: number | null;
  hoursLeft: number | null;
  missed: number;
  recipientIds?: string[];
  createdById?: string;
  createdBy: string;
}
export interface Part {
  name: string;
  quantity: number;
  unitCents: number;
}
export interface Attachment {
  id: string;
  name: string;
  type: string;
  size: number;
}
export interface MaintenanceRecord {
  id: string;
  plan: string | null;
  printer: string;
  printerName: string;
  title: string;
  status: 'done' | 'skipped';
  doneOn: string;
  hours: number | null;
  dueDate: string | null;
  dueHours: number | null;
  missed: number;
  notes: string;
  actorId?: string;
  actor: string;
  createdAt: number;
  voidedAt: number | null;
  voidedById?: string;
  voidedBy: string | null;
  voidReason: string | null;
  canChange: boolean;
  // Only for those who may see what the printer costs.
  parts?: Part[];
  extraCents?: number;
  totalCents?: number;
  shared?: boolean;
  reversed?: boolean;
  files?: Attachment[];
}
type Named = { id: string; username: string };
export interface Printer {
  id: string;
  name: string;
  hours: number;
  shared: boolean;
  // Only for those who manage maintenance.
  owners?: string[];
}
export interface Overview {
  today: string;
  plans: Plan[];
  printers: Printer[];
  people?: Named[];
  partners?: Named[];
  categories?: { id: string; name: string }[];
}

export const formatDay = (day: string) =>
  new Date(`${day}T00:00:00Z`).toLocaleDateString(i18n.language, { timeZone: 'UTC' });
export const formatHours = (hours: number) => `${hours.toLocaleString(i18n.language, { maximumFractionDigits: 1 })} h`;
export const newRequestId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join('');
// Hours typed with a comma or a point; NaN when it isn't a number.
export const parseHours = (value: string) => (value.trim() ? Number(value.trim().replace(',', '.')) : NaN);

export type Frequency = 'none' | 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'YEARLY' | 'custom';
// The common rules, from a frequency and an interval. On a fixed calendar, days
// that some months don't have fall on the last day there is.
export function buildRule(frequency: Frequency, interval: number, mode: Plan['mode'], date: string) {
  const rule = `FREQ=${frequency}${interval > 1 ? `;INTERVAL=${interval}` : ''}`;
  const [, month, day] = date.split('-').map(Number);
  if (mode !== 'fixed' || !(day > 28)) return rule;
  const days = [28, 29, 30, 31].filter((d) => d <= day).join();
  if (frequency === 'MONTHLY') return `${rule};BYMONTHDAY=${days};BYSETPOS=-1`;
  if (frequency === 'YEARLY' && month === 2) return `${rule};BYMONTH=2;BYMONTHDAY=28,29;BYSETPOS=-1`;
  return rule;
}
export function readRule(rule: string | null): { frequency: Frequency; interval: number } {
  if (!rule) return { frequency: 'none', interval: 1 };
  const found =
    /^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)(?:;INTERVAL=(\d+))?(;BYMONTH=2)?(;BYMONTHDAY=28(,\d\d)+;BYSETPOS=-1)?$/.exec(
      rule
    );
  if (!found) return { frequency: 'custom', interval: 1 };
  return { frequency: found[1] as Frequency, interval: Number(found[2] || 1) };
}
const every: Record<string, string> = {
  DAILY: 'Every {{count}} days',
  WEEKLY: 'Every {{count}} weeks',
  MONTHLY: 'Every {{count}} months',
  YEARLY: 'Every {{count}} years',
};
export function describeSchedule(plan: Pick<Plan, 'rrule' | 'mode' | 'hoursEvery'>) {
  const { frequency, interval } = readRule(plan.rrule);
  const parts = [];
  if (frequency === 'custom') parts.push(plan.rrule!);
  else if (frequency !== 'none') parts.push(i18n.t(every[frequency], { count: interval }));
  if (plan.hoursEvery != null)
    parts.push(i18n.t('Every {{hours}} of printing', { hours: formatHours(plan.hoursEvery) }));
  if (!parts.length) return i18n.t('Once');
  const [first, second] = parts;
  return second ? `${first} ${i18n.t('or')} ${second[0].toLowerCase()}${second.slice(1)}` : first;
}
export function dueText(plan: Pick<Plan, 'dueDate' | 'dueHours'>) {
  return [plan.dueDate && formatDay(plan.dueDate), plan.dueHours != null && formatHours(plan.dueHours)]
    .filter(Boolean)
    .join(` ${i18n.t('or')} `);
}
export function leftText(plan: Pick<Plan, 'daysLeft' | 'hoursLeft'>) {
  const parts = [];
  if (plan.daysLeft != null)
    parts.push(
      plan.daysLeft === 0
        ? i18n.t('Today')
        : plan.daysLeft < 0
          ? i18n.t('{{count}} days late', { count: -plan.daysLeft })
          : i18n.t('In {{count}} days', { count: plan.daysLeft })
    );
  if (plan.hoursLeft != null)
    parts.push(
      plan.hoursLeft <= 0
        ? i18n.t('{{hours}} over the limit', { hours: formatHours(-plan.hoursLeft) })
        : i18n.t('{{hours}} left', { hours: formatHours(plan.hoursLeft) })
    );
  return parts.join(' · ');
}
export const statusLabels: Record<string, string> = {
  overdue: 'Late',
  today: 'Due today',
  upcoming: 'Scheduled',
  ended: 'Ended',
  done: 'Carried out',
  skipped: 'Skipped',
  voided: 'Undone',
};

// Generic starting points; the printer's manual has the final word.
export const templates: { title: string; frequency: Frequency; interval: number; hours: number | null }[] = [
  { title: 'Lubricate the axes', frequency: 'MONTHLY', interval: 3, hours: 200 },
  { title: 'Clean the bed', frequency: 'WEEKLY', interval: 1, hours: null },
  { title: 'Check the belts', frequency: 'MONTHLY', interval: 1, hours: 100 },
  { title: 'Replace the nozzle', frequency: 'MONTHLY', interval: 6, hours: 400 },
  { title: 'Clean the fans', frequency: 'MONTHLY', interval: 2, hours: null },
  { title: 'Check the screws', frequency: 'MONTHLY', interval: 3, hours: null },
];

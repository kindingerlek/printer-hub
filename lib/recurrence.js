// When a recurring maintenance is due. Dates are whole days, written as
// "YYYY-MM-DD"; the rule is an RFC 5545 RRULE without a start or a time zone.
const { RRule } = require('rrule');

const KEYS = ['FREQ', 'INTERVAL', 'UNTIL', 'COUNT', 'BYDAY', 'BYMONTHDAY', 'BYMONTH', 'BYSETPOS', 'BYWEEKNO', 'BYYEARDAY', 'WKST'];
const FREQS = ['DAILY', 'WEEKLY', 'MONTHLY', 'YEARLY'];
const DAY = 24 * 3600 * 1000;
// Rules that never match (30 February) must stop somewhere.
const HORIZON_YEARS = 50;

const pad = (n) => String(n).padStart(2, '0');
const toDate = (day) => new Date(`${day}T00:00:00Z`);
const toDay = (date) => date.toISOString().slice(0, 10);
// The calendar day where the hub runs (TZ).
const localDay = (now = Date.now()) => {
  const d = new Date(now);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const isDay = (value) =>
  typeof value === 'string' && /^20\d\d-\d\d-\d\d$/.test(value) && !Number.isNaN(+toDate(value)) && toDay(toDate(value)) === value;
const addDays = (day, n) => toDay(new Date(+toDate(day) + n * DAY));
const daysBetween = (from, to) => Math.round((toDate(to) - toDate(from)) / DAY);

function parse(text) {
  const invalid = () => new Error('Invalid recurrence rule');
  if (typeof text !== 'string' || text.length > 200) throw invalid();
  const rule = text.trim().toUpperCase().replace(/^RRULE:/, '').replace(/;$/, '');
  const parts = {};
  for (const pair of rule.split(';')) {
    const [key, value, extra] = pair.split('=');
    if (!KEYS.includes(key) || !value || extra !== undefined || key in parts || !/^[A-Z0-9,+-]+$/.test(value)) throw invalid();
    parts[key] = value;
  }
  if (!FREQS.includes(parts.FREQ)) throw invalid();
  for (const key of ['INTERVAL', 'COUNT'])
    if (parts[key] && !(/^\d{1,3}$/.test(parts[key]) && Number(parts[key]) > 0)) throw invalid();
  if (parts.UNTIL && !/^\d{8}(T\d{6}Z)?$/.test(parts.UNTIL)) throw invalid();
  let options;
  try {
    options = RRule.parseString(rule);
    new RRule({ ...options, dtstart: toDate('2026-01-01') });
  } catch {
    throw invalid();
  }
  if (options.until && Number.isNaN(+options.until)) throw invalid();
  return { rule, parts, options };
}

function build(options, start, from) {
  const horizon = toDate(from);
  horizon.setUTCFullYear(horizon.getUTCFullYear() + HORIZON_YEARS);
  const until = options.until && options.until < horizon ? options.until : horizon;
  return new RRule({ ...options, dtstart: toDate(start), until });
}

// First occurrence on or after `from` (or strictly after it), null when over.
function next(text, start, from, inclusive = false) {
  const { options } = parse(text);
  const found = build(options, start, from < start ? start : from).after(toDate(from), inclusive);
  return found ? toDay(found) : null;
}

// Same interval counted again from the day it was done. Months without that day
// use their last one, instead of being skipped as an RRULE would.
function afterCompletion(text, done) {
  const { parts, options } = parse(text);
  if (Object.keys(parts).some((key) => !['FREQ', 'INTERVAL', 'UNTIL', 'WKST'].includes(key))) return next(text, done, done);
  const n = Number(parts.INTERVAL || 1);
  let day;
  if (parts.FREQ === 'DAILY') day = addDays(done, n);
  else if (parts.FREQ === 'WEEKLY') day = addDays(done, 7 * n);
  else {
    const [y, m, d] = done.split('-').map(Number);
    const months = m - 1 + n * (parts.FREQ === 'YEARLY' ? 12 : 1);
    const last = new Date(Date.UTC(y, months + 1, 0)).getUTCDate();
    day = toDay(new Date(Date.UTC(y, months, Math.min(d, last))));
  }
  return options.until && toDate(day) > options.until ? null : day;
}

// How many later occurrences have also come by today.
function missed(text, start, due, today) {
  if (due >= today) return 0;
  return build(parse(text).options, start, today).between(new Date(+toDate(due) + 1), toDate(today), true).length;
}

function preview(text, mode, start, count = 5) {
  const days = [];
  let day = next(text, start, start, true);
  while (day && days.length < count) {
    days.push(day);
    day = mode === 'completion' ? afterCompletion(text, day) : next(text, start, day);
  }
  return days;
}

module.exports = { parse, next, afterCompletion, missed, preview, localDay, isDay, addDays, daysBetween };

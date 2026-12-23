// Everything the story left behind, as text that is the same on every run: dates
// become a distance from today, and what is secret or internal is left out.
const crypto = require('node:crypto');
const { get, spoolman, dayStart, LAST_DAY, NAMES, ids } = require('./hub');

// spoolmanUpdatedAt is when the hub last read Spoolman, which it does again as soon as the demo opens.
const HIDDEN = new Set(['spoolmanUpdatedAt', 'token', 'avatarUrl', 'registered', 'updatedAt', 'temps', 'size']);
const today = dayStart(LAST_DAY), DAY = 864e5;
const when = (ms) => `T${((ms - today) / 1000).toFixed(0)}s`;
function normal(value, k) {
  if (HIDDEN.has(k)) return undefined;
  if (Array.isArray(value)) return value.map((v) => normal(v));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, v]) => [key, normal(v, key)]).filter(([, v]) => v !== undefined));
  if (typeof value === 'number' && value > today - 100 * DAY && value < today + 400 * DAY) return when(value);
  if (typeof value !== 'string') return value;
  return value
    .replace(/\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|\+00:00)?/g, (s) => when(Date.parse(/[Z+]/.test(s.slice(19)) ? s : `${s}Z`)))
    .replace(/\b20\d\d-\d\d-\d\d\b/g, (s) => `D${Math.round((Date.parse(s) - today) / DAY)}`);
}

async function snapshot() {
  const out = {};
  for (const url of ['/api/users', '/api/permissions', '/api/printer-setup', '/api/jobs', '/api/attempts', '/api/print-requests', '/api/print-requests/queue', '/api/spools', '/api/spoolman', '/api/spool-usage',
    '/api/library', '/api/library/folders', '/api/timelapses', '/api/maintenance', '/api/maintenance/records', '/api/maintenance/meter/ad5m', '/api/maintenance/meter/kobrax',
    '/api/printer-assets', '/api/spool-accounts', '/api/asset-transfers', '/api/expense-history', '/api/debts', '/api/expense-options', '/api/cost-settings', '/api/display-settings', '/api/home-assistant/actions'])
    out[url] = await get('admin', url);
  for (const job of out['/api/jobs'].filter((j) => !j.manual)) out[`closing ${job.id}`] = await get('admin', `/api/closings/${job.id}`);
  for (const who of Object.keys(NAMES).filter((w) => out['/api/users'].some((u) => u.id === ids[w]))) {
    for (const filter of ['inbox', 'archived', 'snoozed']) out[`notifications ${who} ${filter}`] = await get(who, `/api/notifications?filter=${filter}`);
    out[`statement ${who}`] = await get('admin', `/api/member-statement/${ids[who]}`);
  }
  out.filaments = await spoolman('GET', '/filament');
  const text = JSON.stringify(normal(out), null, 1);
  return { text, hash: crypto.createHash('sha256').update(text).digest('hex').slice(0, 16) };
}
module.exports = { snapshot };

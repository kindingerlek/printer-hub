// What the people in the story can do. Each verb calls the hub's own API as that
// person and records one sentence, made from the same values it sends.
const { test, request } = require('@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const { buildForecast } = require('../../lib/cost-forecast');
const { gcode, stl, picture } = require('./shapes');

const need = (name) => process.env[name] || (() => { throw new Error(`${name} is missing. Run scripts/demo-seed/reset.sh instead.`); })();
const HUB = need('HUB_URL'), CONTROL = need('CONTROL_URL'), SPOOLMAN = need('SPOOLMAN_SEED_URL');
const PASSWORD = '123456'; // every account of the demo
const DAY = 864e5;
const LAST_DAY = 56; // the day the seed runs; the story ends the day before

const NAMES = { admin: 'Admin', 'alice.carter': 'Alice', 'ben.walker': 'Ben', 'chloe.morgan': 'Chloe', 'daniel.reed': 'Daniel', 'emma.stone': 'Emma', 'frank.hughes': 'Frank' };
const PRINTERS = { ad5m: 'Adventurer 5M', kobrax: 'Kobra X' };
const ids = {}, rolls = {}, plans = {}, files = {};

const name = (who) => NAMES[who];
const money = (cents) => `$${(cents / 100).toFixed(2)}`;
const list = (parts) => (parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`);
// A quote that ends the sentence, without a second full stop.
const quote = (text) => `“${text}”${/[.!?]$/.test(text) ? '' : '.'}`;
const duration = (min) => [Math.floor(min / 60) && `${Math.floor(min / 60)} h`, min % 60 && `${min % 60} min`].filter(Boolean).join(' ');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let keys = 0;
const key = () => `demo-request-${String(++keys).padStart(6, '0')}`; // the API asks for a unique one per entry

// ---- Requests --------------------------------------------------------------------

let plain = null; // for the control server and Spoolman
const sessions = {};
async function answer(response, what) {
  const text = await response.text();
  if (!response.ok()) throw new Error(`${what}: ${response.status()} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}
const outside = async () => (plain ||= await request.newContext());
const control = async (what, data) => answer(await (await outside()).post(`${CONTROL}/${what}`, { data }), what);
const spoolman = async (method, url, data) => answer(await (await outside()).fetch(`${SPOOLMAN}/api/v1${url}`, { method, data: data && JSON.stringify(data), headers: { 'Content-Type': 'application/json' } }), `Spoolman ${method} ${url}`);

const DESK = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36';
const PHONE = 'Mozilla/5.0 (Linux; Android 16; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Mobile Safari/537.36';
const device = (ip, userAgent) => request.newContext({ baseURL: HUB, userAgent, extraHTTPHeaders: { 'X-Forwarded-For': ip } });
async function signIn(who, { ip = `192.168.1.${20 + Object.keys(NAMES).indexOf(who)}`, userAgent = DESK } = {}) {
  const context = await device(ip, userAgent);
  await answer(await context.post('/api/auth/login', { data: { username: who, password: PASSWORD } }), `${who} signs in`);
  return context;
}
async function call(who, method, url, data, headers) {
  const send = async () => (await (sessions[who] ||= await signIn(who))).fetch(url, { method, data, headers });
  let response = await send();
  if (response.status() === 401) { delete sessions[who]; response = await send(); } // away for over 30 days
  return answer(response, `${who} ${method} ${url}`);
}
const get = (who, url) => call(who, 'GET', url);
const post = (who, url, data = {}) => call(who, 'POST', url, data);
const patch = (who, url, data) => call(who, 'PATCH', url, data);
const put = (who, url, data) => call(who, 'PUT', url, data);
const upload = (who, url, data, type = 'application/octet-stream') => call(who, 'POST', url, data, { 'Content-Type': type });

// ---- Time and the written story ----------------------------------------------------

const today = Math.floor(Date.now() / DAY) * DAY;
const dayStart = (day) => today - (LAST_DAY - day) * DAY;
const date = (day) => new Date(dayStart(day)).toISOString().slice(0, 10);
const now = async () => (await control('clock', {})).now;
const at = (day, hour, minute = 0) => control('clock', { to: dayStart(day) + (hour * 60 + minute) * 6e4 });
const wait = async (minutes) => control('clock', { to: (await now()) + minutes * 6e4 });

const chapters = [];
function chapter(title, work) {
  test(title, async () => {
    chapters.push({ title, events: [] });
    await work();
  });
}
async function event(sentence, work) {
  const time = await now();
  chapters.at(-1).events.push({ time, sentence });
  return test.step(sentence, work);
}
function writeStory(file) {
  const out = [
    '# The demo’s story', '',
    '<!-- Written by scripts/demo-seed/reset.sh from the story it runs. Change scripts/demo-seed/story.spec.js instead. -->', '',
    `What happens in the demo, in order. Each line is one step of \`scripts/demo-seed/story.spec.js\`, done through the hub’s API. Day ${LAST_DAY} is the day the seed runs and times are in UTC.`, '',
    `Everyone’s password is \`${PASSWORD}\`: ${list(Object.keys(NAMES).filter((who) => who !== 'frank.hughes').map((who) => `\`${who}\``))}.`,
  ];
  let count = 0;
  for (const { title, events } of chapters) {
    out.push('', `## ${title}`);
    let last = null;
    for (const { time, sentence } of events) {
      const day = LAST_DAY - Math.round((today - Math.floor(time / DAY) * DAY) / DAY);
      if (day !== last) out.push('', `### Day ${day}`, '');
      last = day;
      out.push(`${++count}. \`${new Date(time).toISOString().slice(11, 16)}\` ${sentence}`);
    }
  }
  fs.writeFileSync(file, out.join('\n') + '\n');
  return count;
}

// ---- Accounts ----------------------------------------------------------------------

async function signUp(code) {
  await event('Admin signed up for the first time.', async () => {
    const context = await device('192.168.1.20', DESK);
    ids.admin = (await answer(await context.post('/api/auth/setup', { data: { code, username: 'admin', password: PASSWORD, name: 'Workshop Admin' } }), 'setup')).user.id;
    sessions.admin = context;
  });
}
const addUser = (who, fullName, role, partner) =>
  event(`Admin added the user ${who} (${fullName}) with the base profile ${role[0].toUpperCase() + role.slice(1)}${partner ? ', as a partner who shares costs' : ''}.`, async () => {
    ids[who] = (await post('admin', '/api/users', { username: who, name: fullName, password: PASSWORD, role, partner })).id;
  });
const setPhoto = (who, file) => event(`${name(who)} added a profile photo.`, () =>
  patch(who, '/api/auth/avatar', { photo: fs.readFileSync(path.join(__dirname, 'avatars', file)).toString('base64') }));

// ---- Filament ----------------------------------------------------------------------

const FILAMENTS = {}, vendors = {};
async function addFilament(k, brand, label, material, price, color, o = {}) {
  FILAMENTS[k] = { label, material, price, color };
  await event(`Admin added ${label} by ${brand} to the filament catalog, at ${money(price)} per kg.`, async () => {
    vendors[brand] ||= (await spoolman('POST', '/vendor', { name: brand, comment: 'Fictional brand', empty_spool_weight: 190 })).id;
    FILAMENTS[k].id = (await spoolman('POST', '/filament', { name: label, vendor_id: vendors[brand], material, density: 1.24, diameter: 1.75, weight: 1000, spool_weight: 190,
      price: price / 100, color_hex: color, settings_extruder_temp: 210, settings_bed_temp: 60, ...o })).id;
  });
}
const rollName = (k) => FILAMENTS[rolls[k].filament].label;
// Members can't register rolls, so Admin does it for them.
async function buy(who, k, { filament = k, price = FILAMENTS[filament].price, grams = 1000, location, lot, comment, paid }) {
  const by = ['admin', 'alice.carter', 'ben.walker'].includes(who) ? who : 'admin';
  const size = grams === 1000 ? 'a 1 kg roll' : `an opened roll with ${grams} g`;
  const text = grams === 0 ? `${name(who)} registered an empty roll of ${FILAMENTS[filament].label}, bought long ago for ${money(price)}.`
    : `${name(who)} bought ${size} of ${FILAMENTS[filament].label} for ${money(price)}${by === who ? '' : `, and ${name(by)} registered it`}.`;
  await event(text, async () => {
    const made = await post(by, '/api/spoolman/spools', { filamentId: FILAMENTS[filament].id, initialWeight: 1000, remainingWeight: grams, price: price / 100, location, lotNumber: lot, spoolWeight: 190, comment, buyerId: ids[who] });
    rolls[k] = { id: made.id, filament, price, bought: await now() };
  });
  if (paid) {
    const owners = Object.entries(paid);
    const text = owners.length === 1 ? `Admin put the ${rollName(k)} roll in ${name(owners[0][0])}’s name.`
      : `Admin split the ${rollName(k)} roll: ${list(owners.map(([u, cents]) => `${name(u)} paid ${money(cents)}`))}.`;
    await event(text, () => post('admin', '/api/spool-accounts', { action: 'register', spool: rolls[k].id, grams, owners: owners.map(([u, cents]) => ({ id: ids[u], paid: cents })) }));
  }
}
const load = (who, printer, slot, k) =>
  event(`${name(who)} loaded ${rollName(k)} into ${printer === 'kobrax' ? `slot ${slot + 1} of the Kobra X` : 'the Adventurer 5M'}.`, () =>
    post(who, '/api/spools', { printerId: printer, slot, spoolmanId: rolls[k].id }));
async function chipIn(who, k, cents) {
  await event(`${name(who)} chipped in ${money(cents)} for a share of the ${rollName(k)} roll.`, async () => {
    const revision = (await get('admin', '/api/spool-accounts')).contributions.find((c) => c.spool === rolls[k].id).revision;
    const body = { action: 'contribute', spool: rolls[k].id, revision, owners: [{ id: ids[who], paid: cents }] };
    const { preview } = await post('admin', '/api/spool-accounts', { ...body, preview: true });
    await post('admin', '/api/spool-accounts', { ...body, expected: preview });
  });
}

// ---- Library -----------------------------------------------------------------------

async function addFile(who, k, fileName, { folder, tags, model, print }) {
  await event(`${name(who)} uploaded ${model ? 'the model' : 'the print file'} “${fileName}”${folder ? ` to the folder ${folder}` : ''}.`, async () => {
    const item = await upload(who, `/api/library?name=${encodeURIComponent(fileName)}${folder ? `&folder=${encodeURIComponent(folder)}` : ''}`, model ? stl(model) : gcode(print).data);
    if (model) await upload(who, `/api/library/${item.id}/thumb`, picture(model), 'image/png');
    if (tags) await patch(who, `/api/library/${item.id}`, { tags });
    files[k] = { id: item.id, name: fileName, owner: who, version: 1, ...print };
  });
}
async function addVersion(who, k, shape, scale, message) {
  const file = files[k];
  await event(`${name(who)} uploaded version ${file.version + 1} of “${file.name}”: ${quote(message)}`, async () => {
    await upload(who, `/api/library/${file.id}/versions?name=${encodeURIComponent(file.name)}&message=${encodeURIComponent(message)}&base=${file.version}`, stl(shape, scale));
    // Only the owner may set the picture, as their browser does when it sees the new version.
    await upload(file.owner, `/api/library/${file.id}/thumb`, picture(shape), 'image/png');
    file.version += 1;
  });
}

// ---- Requests ------------------------------------------------------------------------

const requests = {};
async function ask(who, k, title, { file, notes = '', ...print }) {
  await event(`${name(who)} requested “${title}”${notes ? `, noting: ${quote(notes)}` : '.'}`, async () => {
    const item = await post(who, '/api/print-requests', { title, notes, fileName: file, fileBase64: gcode(print).data.toString('base64') });
    requests[k] = { ...item, title, file, who, print };
  });
}
const update = (k, item) => Object.assign(requests[k], { version: item.version, status: item.status });
async function approve(who, k, { slots = [0], kwh = '0.18', enqueue = true, reason = '' } = {}) {
  const r = requests[k], printer = r.print.printer || 'ad5m';
  const options = await get(who, `/api/print-requests/${r.id}/cost-options`);
  const loaded = (await get(who, '/api/spools')).filter((s) => s.printerId === printer);
  // The hub only reads roll prices in BRL, so in dollars the approver types the price per kg.
  const choices = {}, colors = options.colors.map((color, i) => {
    const { spoolmanId } = loaded.find((s) => s.slot === (slots[i] ?? slots[0]));
    const roll = options.rolls.find((entry) => entry.spoolmanId === spoolmanId);
    const manualPrice = (Object.values(rolls).find((entry) => entry.id === spoolmanId).price / 100).toFixed(2);
    choices[color.index] = { roll, manualPrice };
    return { index: color.index, roll: roll.key, manualPrice };
  });
  const forecast = buildForecast({ colors: options.colors, choices, energy: { kwh, tariff: options.energyTariff, source: 'default' } });
  await event(`${name(who)} approved “${r.title}” with an expected cost of ${money(forecast.totalCents)}${enqueue ? ' and put it in the queue' : ''}${reason ? `: ${quote(reason)}` : '.'}`, async () =>
    update(k, await post(who, `/api/print-requests/${r.id}/decision`, { decision: 'approved', reason, version: r.version, enqueue,
      cost: { colors, energy: { kwh, tariff: null }, expectedCents: forecast.totalCents, pending: false } })));
}
const reject = (who, k, reason) => event(`${name(who)} rejected “${requests[k].title}”: ${quote(reason)}`, async () =>
  update(k, await post(who, `/api/print-requests/${requests[k].id}/decision`, { decision: 'rejected', reason, version: requests[k].version })));
const revise = (k, message, { file, ...print }) => event(`${name(requests[k].who)} sent a new file for “${requests[k].title}”: ${quote(message)}`, async () => {
  const r = requests[k];
  update(k, await put(r.who, `/api/print-requests/${r.id}/file`, { version: r.version, message, fileName: file, fileBase64: gcode(print).data.toString('base64') }));
  Object.assign(r, { file, print });
});
const enqueue = (k) => event(`${name(requests[k].who)} put “${requests[k].title}” in the queue.`, async () =>
  update(k, await post(requests[k].who, `/api/print-requests/${requests[k].id}/enqueue`, { version: requests[k].version })));

// ---- Prints --------------------------------------------------------------------------

async function until(what, test, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(20)) {
    const found = await test();
    if (found) return found;
  }
  throw new Error(`Timed out waiting until ${what}`);
}
const printerState = async (id) => (await get('admin', '/api/printers')).find((p) => p.id === id);
// The log entry of this print, not of an earlier one of the same file.
const jobOf = async (p) => (await get('admin', '/api/jobs')).find((j) => j.file === p.file && j.startedAt >= p.since);

// `what`: { request: key } or { file: key }. `holdAt` stops the print there until it's resumed or cancelled.
async function start(who, what, slots = [0], holdAt = null) {
  const r = what.request && requests[what.request], f = what.file && files[what.file];
  const print = r ? r.print : f, printer = print.printer || 'ad5m', title = r ? `“${r.title}”` : `“${f.name}”`;
  const used = [...new Set(slots)];
  const loaded = (await get(who, '/api/spools')).filter((s) => s.printerId === printer);
  const names = used.map((slot) => rollName(Object.keys(rolls).find((k) => rolls[k].id === loaded.find((s) => s.slot === slot).spoolmanId)));
  const since = await now();
  await event(`${name(who)} started printing ${title} on the ${PRINTERS[printer]} with ${list(names)}.`, async () => {
    await control('hold', { printer, progress: holdAt });
    const version = r && { id: r.id, version: r.version };
    if (r) await post(who, `/api/printers/${printer}/request-file`, version);
    else await post(who, `/api/library/${f.id}/send`, { printerId: printer });
    const options = await get(who, `/api/printers/${printer}/print-options?${r ? `request=${r.id}&version=${r.version}` : `file=${encodeURIComponent(f.name)}`}`);
    const mapping = {}, confirmedRolls = {};
    options.colors.forEach((color, i) => {
      mapping[color.index] = slots[i] ?? slots[0];
      confirmedRolls[color.index] = options.slots.find((s) => s.index === mapping[color.index]).roll.id;
    });
    await post(who, `/api/printers/${printer}/print`, { ...(r ? { request: version } : { file: f.name }), mapping, confirmedRolls, autoLevel: true });
    await until('the print starts', async () => (await printerState(printer)).status !== 'idle');
    if (holdAt != null) await until('the print gets there', async () => { const p = await printerState(printer); return p.status === 'printing' && p.job.progress >= holdAt; });
  });
  return { printer, file: r ? r.file : f.name, title, print, who, since };
}
const settledTimelapse = (file) => until('the timelapse is ready', async () =>
  !(await get('admin', '/api/timelapses')).some((t) => t.file === file && ['recording', 'encoding'].includes(t.status)));
async function finish(p, clearedBy = p.who) {
  await control('hold', { printer: p.printer, progress: null });
  const job = await until('the print ends', async () => { const j = await jobOf(p); return j?.endedAt && j; });
  await until('the filament is taken off the roll', async () => {
    const debits = await get('admin', `/api/jobs/${job.id}/spool-debits`);
    return debits.length && debits.every((d) => d.status === 'applied');
  });
  await settledTimelapse(p.file);
  await event(`${p.title} finished after ${duration(p.print.min)}, using ${p.print.grams} g. ${name(clearedBy)} cleared the plate.`, () => post(clearedBy, `/api/printers/${p.printer}/clear`));
  return { ...p, id: job.id };
}
async function stop(who, p, percent, why) {
  await event(`${name(who)} stopped ${p.title} at ${percent}%: ${why}.`, async () => {
    await post(who, `/api/printers/${p.printer}/cancel`);
    await control('hold', { printer: p.printer, progress: null });
  });
  const job = await until('the print is cancelled', async () => { const j = await jobOf(p); return j?.endedAt && j; });
  await wait(2); // the recording ends once the printer has been still for a minute
  await settledTimelapse(p.file);
  await get('admin', `/api/jobs/${job.id}/attempt`); // measures what it used
  return { ...p, id: job.id };
}
// For a print that stopped: takes what it used off the roll and settles it.
async function settleStopped(who, p) {
  const attempt = await get(who, `/api/jobs/${p.id}/attempt`);
  const used = attempt.rolls.filter((roll) => roll.grams > 0);
  await event(`${name(who)} took the ${used.reduce((sum, roll) => sum + roll.grams, 0)} g used by ${p.title} off the roll.`, async () => {
    for (const roll of used) {
      await post(who, `/api/jobs/${p.id}/spool-debits`, { spoolId: roll.spoolmanId, grams: roll.grams, reason: 'Measured up to the layer it stopped at', soleWriter: true, confirmed: true });
      await post(who, `/api/jobs/${p.id}/spool-debits/${roll.spoolmanId}/send`);
    }
    const { revision } = await get(who, `/api/jobs/${p.id}/attempt`);
    await post(who, `/api/jobs/${p.id}/attempt/reconcile`, { rolls: used.map(({ roll, grams }) => ({ roll, grams })), reason: 'Measured up to the layer it stopped at', revision });
  });
}
const madeFor = (by, p, who, reason) => event(`${name(by)} noted that ${p.title} was printed for ${name(who)}: ${quote(reason)}`, async () =>
  post(by, `/api/jobs/${p.id}/attempt/link`, { to: 'user', user: ids[who], reason, revision: (await get(by, `/api/jobs/${p.id}/attempt`)).revision }));
async function close(p, { charge = true, creditor = 'admin', reason = '' } = {}) {
  const preview = await get('admin', `/api/closings/${p.id}`);
  if (preview.blocks.length) throw new Error(`${p.title} can't be closed: ${preview.blocks}`);
  const consumer = Object.keys(ids).find((who) => ids[who] === preview.consumer), energy = preview.otherCents;
  const text = charge ? `charged it to ${name(consumer)}${energy ? `, with ${money(energy)} of energy owed to ${name(creditor)}` : ''}` : 'charged nobody';
  await event(`Admin closed the cost of ${p.title} and ${text}${reason ? `: ${quote(reason)}` : '.'}`, () =>
    post('admin', `/api/closings/${p.id}`, { charge, revision: preview.revision, reason, ...(charge ? { otherCents: energy, creditor: energy ? ids[creditor] : null } : {}) }));
}
// A request from approval to a closed cost, for the prints where nothing special happens.
async function deliver(who, k, slots, closing) {
  const p = await finish(await start(who, { request: k }, slots));
  await wait(20);
  if (closing !== null) await close(p, closing);
  return p;
}

// ---- Maintenance -----------------------------------------------------------------------

async function plan(who, k, printer, title, when, body) {
  await event(`${name(who)} planned “${title}” for the ${PRINTERS[printer]}, ${when}.`, async () => {
    plans[k] = { id: (await post(who, '/api/maintenance/plans', { printer, title, ...body })).id, title, printer };
  });
}
const cost = ({ parts = [], extraCents = 0 }) => parts.reduce((sum, p) => sum + p.quantity * p.unitCents, extraCents);
async function maintain(who, k, { notes, parts, extraCents, share }) {
  const total = cost({ parts, extraCents });
  await event(`${name(who)} did “${plans[k].title}” on the ${PRINTERS[plans[k].printer]}${total ? `, spending ${money(total)}${share ? ', shared by the printer’s owners' : ''}` : ''}: ${quote(notes)}`, async () => {
    const { revision } = await get(who, `/api/maintenance/plans/${plans[k].id}`);
    await post(who, `/api/maintenance/plans/${plans[k].id}/complete`, { requestId: key(), revision, notes, parts, extraCents, ...(share ? { share: { categoryId: share.category, paidBy: ids[share.paidBy] } } : {}) });
  });
}
async function repair(who, printer, title, { notes, parts }) {
  const total = cost({ parts });
  return event(`${name(who)} recorded a repair on the ${PRINTERS[printer]}, “${title}”${total ? `, for ${money(total)}` : ''}${notes ? `: ${quote(notes)}` : '.'}`, () =>
    post(who, '/api/maintenance/records', { requestId: key(), printer, title, notes, parts }));
}

// ---- Money -------------------------------------------------------------------------------

async function spend(who, { category, text, cents, printer, paidBy = who }) {
  const options = await get(who, '/api/expense-options');
  const asset = printer && options.assets.find((a) => a.kind === 'printer' && a.id === printer);
  const label = options.categories.find((c) => c.id === category || c.name === category);
  return event(`${name(who)} recorded ${money(cents)} paid by ${name(paidBy)} for “${text}” (${label.name}), shared by ${asset ? `the owners of the ${PRINTERS[printer]}` : 'all partners'}.`, () =>
    post(who, '/api/expenses', { requestId: key(), kind: asset ? 'printer' : 'none', ...(asset ? { asset: printer, revision: asset.revision } : {}), categoryId: label.id, paidBy: ids[paidBy],
      description: text, totalCents: cents, members: asset ? asset.ownership : options.partners.map(({ id }) => ({ id, weight: '1' })) }));
}
const pay = (from, to, cents, text) => event(`${name(from)} paid ${name(to)} ${money(cents)}: ${quote(text)}`, () =>
  post('admin', '/api/financial-entries', { requestId: key(), userId: ids[from], kind: 'payment', cents, description: text, recipientId: ids[to] }));

// ---- Reading the hub's database ------------------------------------------------------------

const rows = async (query, ...params) => (await control('sql', { sql: query, params })).rows;

module.exports = {
  LAST_DAY, NAMES, PHONE, ids, rolls, plans, files, requests, key, control, spoolman, signIn, answer, call, get, post, patch, put, upload, sessions,
  date, dayStart, at, wait, chapter, event, writeStory, signUp, addUser, setPhoto, addFilament, buy, load, chipIn, addFile, addVersion,
  ask, approve, reject, revise, enqueue, update, start, finish, stop, settleStopped, madeFor, close, deliver, until, printerState,
  plan, maintain, repair, spend, pay, rows, picture,
};

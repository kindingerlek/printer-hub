// Starting prints: one at a time per printer, and from the queue with the approved file.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
const { PrintRequests } = require('../lib/print-requests');
const { Dispatch, surelyNotStarted, fileColors, LIMITS } = require('../lib/dispatch');
const { JobLog } = require('../lib/jobs');
const { fakeMoonraker } = require('./fake-printers');
const { startHub } = require('./start-hub');

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const admin = { id: 'admin', role: 'admin' }, ana = { id: 'ana', role: 'member' };
const gcode = (body = 'G1 X1') => Buffer.from(`; filament_type = PLA\n; filament used [g] = 10\n; estimated printing time = 1h\n${body}\n`);
const sha = (data) => crypto.createHash('sha256').update(data).digest('hex');
const deferred = () => { let settle; const promise = new Promise((resolve, reject) => { settle = { resolve, reject }; }); return { promise, ...settle }; };
const plan = [{ color: 0, slot: 0, rollId: 'r', spoolmanId: 7, material: 'PLA', grams: 10, balanceGrams: 500, balanceAt: 1 }];

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-'));
  const store = new ExpenseStore(dir);
  const hub = { dir, store, db: store.db, left: [] };
  hub.requests = new PrintRequests(store.db, () => null, { dispatching: (id) => !!hub.dispatch.activeForRequest(id) });
  hub.restart = () => { hub.dispatch = new Dispatch(store.db, hub.requests, { dequeued: (row) => hub.left.push(row.requestId) }); return hub.dispatch; };
  hub.restart();
  hub.queued = (title = 'Part', file = gcode()) => {
    const { id } = hub.requests.create(ana, { title, fileName: 'part.gcode', file });
    return hub.requests.decide(id, admin, { decision: 'approved', reason: '', version: 1, enqueue: true });
  };
  hub.start = (more = {}, steps = {}) =>
    hub.dispatch.start({ printerId: 'p', actorId: 'op', fileName: 'part.gcode', ...more }, { prepare: async () => plan, send: async () => {}, ...steps });
  hub.startRequest = (item, steps, printerId = 'p') => hub.start({ printerId, sha256: item.fileSha256, request: { id: item.id, version: item.version } }, steps);
  hub.done = () => { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return hub;
}
const lost = () => { throw Object.assign(new TypeError('fetch failed'), { cause: Object.assign(new Error('reset'), { code: 'ECONNRESET' }) }); };
const refusal = () => { throw Object.assign(new Error('Printer said no'), { notStarted: true }); };
const jobOf = (id, more = {}) => ({ id, printerId: 'p', file: 'part.gcode', outcome: 'printing', startedAt: Date.now(), ...more });

test('only one start per printer, saved before the printer is called', async () => {
  const hub = setup();
  try {
    const gate = deferred();
    let calls = 0;
    const first = hub.start({}, { send: () => { calls++; assert.equal(hub.dispatch.active('p').state, 'sending'); return gate.promise; } });
    assert.equal(hub.dispatch.active('p').state, 'reserved');
    await assert.rejects(hub.start({ actorId: 'other' }, { send: async () => { calls++; } }), { status: 409 });
    assert.equal((await hub.start({ printerId: 'q' })).state, 'started', 'another printer is free');
    gate.resolve();
    const row = await first;
    assert.equal(calls, 1);
    assert.deepEqual([row.state, row.actorId, row.requestId, row.plan], ['started', 'op', null, plan]);
    // Accepted, but the printer still looks idle: a second click must not get through.
    await assert.rejects(hub.start(), { status: 409 });
    assert.deepEqual(hub.dispatch.events(row.id).map((e) => e.state), ['reserved', 'sending', 'started']);
    // The database holds the rule by itself.
    assert.throws(() => hub.db.exec("INSERT INTO print_dispatches (id, printer_id, actor_id, created_at, file_name, state) VALUES ('x', 'p', 'a', 1, 'f', 'reserved')"), /UNIQUE/);
  } finally { hub.done(); }
});

test('a refusal frees the printer and keeps the place in the queue', async () => {
  const hub = setup();
  try {
    const item = hub.queued();
    await assert.rejects(hub.startRequest(item, { send: async () => refusal() }), /said no/);
    await assert.rejects(hub.startRequest(item, { prepare: async () => { throw new Error('Rolls changed'); } }), /Rolls changed/);
    assert.equal(hub.dispatch.active('p'), null);
    assert.equal(hub.requests.get(item.id).queued, true);
    assert.deepEqual(hub.dispatch.inWindow('p', 0, Infinity).map((r) => r.state), ['failed', 'failed']);
    assert.equal((await hub.startRequest(item)).state, 'started');
    assert.equal(hub.requests.get(item.id).queued, false);
    assert.equal(hub.requests.queueHistory(item.id).at(-1).cause, 'printing');
    assert.deepEqual(hub.left, [item.id]);
  } finally { hub.done(); }
});

test('no answer keeps the printer taken until the print is seen or someone checks', async () => {
  const hub = setup();
  try {
    const item = hub.queued();
    await assert.rejects(hub.startRequest(item, { send: async () => lost() }), { status: 504 });
    const row = hub.dispatch.active('p');
    assert.equal(row.state, 'uncertain');
    assert.equal(hub.requests.get(item.id).queued, true);
    await assert.rejects(hub.start(), /wasn’t confirmed/);
    await assert.rejects(hub.startRequest(item, {}, 'q'), /already being started/);
    await assert.rejects(hub.dispatch.uploading('p', async () => {}), { status: 409 });
    // Idle, or busy with something else, says nothing about it.
    hub.dispatch.observe({ id: 'p', online: true, status: 'idle' }, null, Date.now() + 3600e3);
    hub.dispatch.observe({ id: 'p', online: true, status: 'printing', job: { file: 'other.gcode' } });
    assert.equal(hub.dispatch.opened(jobOf('older', { startedAt: row.sentAt - 2000 })), null);
    assert.equal(hub.dispatch.opened(jobOf('late', { startedAt: Date.now() + LIMITS.after + 1000 })), null);
    assert.equal(hub.dispatch.active('p').state, 'uncertain');

    assert.equal(hub.dispatch.opened(jobOf('j1')).state, 'started');
    assert.equal(hub.dispatch.active('p'), null);
    assert.equal(hub.dispatch.ofJob('j1').id, row.id);
    assert.equal(hub.requests.ofJob(jobOf('j1')).id, item.id);
    assert.equal(hub.requests.get(item.id).queued, false);

    // After a cancelled print its owner can queue it again.
    hub.db.exec("UPDATE print_attempts SET outcome = 'cancelled' WHERE job_id = 'j1'");
    assert.equal(hub.requests.enqueue(item.id, ana, { version: 1 }).queued, true);

    await assert.rejects(hub.startRequest(item, { send: async () => lost() }), { status: 504 });
    const again = hub.dispatch.active('p');
    assert.throws(() => hub.dispatch.resolve(row.id, 'p', 'op', false), { status: 409 });
    assert.throws(() => hub.dispatch.resolve(again.id, 'q', 'op', false), { status: 409 });
    assert.equal(hub.dispatch.resolve(again.id, 'p', 'boss', false).state, 'released');
    assert.equal(hub.dispatch.events(again.id).at(-1).actorId, 'boss');
    assert.equal(hub.requests.get(item.id).queued, true);
    await assert.rejects(hub.startRequest(item, { send: async () => lost() }), { status: 504 });
    hub.dispatch.resolve(hub.dispatch.active('p').id, 'p', 'boss', true);
    assert.equal(hub.requests.get(item.id).queued, false);
    // Its job can still show up after leveling.
    assert.equal(hub.dispatch.opened(jobOf('j2')).requestId, item.id);
  } finally { hub.done(); }
});

test('a restart during a start leaves it for review', async () => {
  const hub = setup();
  try {
    const item = hub.queued(), gate = deferred();
    const cut = hub.startRequest(item, { send: () => gate.promise }).catch(() => {});
    await sleep(0);
    hub.restart();
    assert.equal(hub.dispatch.active('p').state, 'uncertain');
    await assert.rejects(hub.start(), { status: 409 });
    hub.dispatch.observe({ id: 'p', online: true, status: 'preparing', job: { file: 'part.gcode' } });
    assert.equal(hub.dispatch.active('p').state, 'started');
    assert.equal(hub.requests.get(item.id).queued, false);
    gate.resolve();
    await cut;
  } finally { hub.done(); }
});

test('an accepted start that never prints frees the printer', async () => {
  const hub = setup();
  try {
    const { id, sentAt } = await hub.start();
    hub.dispatch.observe({ id: 'p', online: true, status: 'idle' });
    assert.ok(hub.dispatch.active('p'), 'the printer may be slow to show it');
    hub.dispatch.observe({ id: 'p', online: true, status: 'idle' }, null, sentAt + LIMITS.unseen + 1);
    assert.equal(hub.dispatch.get(id).state, 'released');
    await hub.start();
    hub.dispatch.observe({ id: 'p', online: true, status: 'preparing', job: { file: 'part.gcode' } });
    hub.dispatch.observe({ id: 'p', online: true, status: 'idle' });
    assert.equal(hub.dispatch.active('p'), null, 'cancelled while leveling');
    assert.equal(hub.dispatch.opened(jobOf('outside')), null, 'a later print of the same file is not this start');
  } finally { hub.done(); }
});

test('a request in dispatch can’t be withdrawn, cancelled, replaced or queued again', async () => {
  const hub = setup();
  try {
    const item = hub.queued(), gate = deferred();
    const now = () => ({ version: 1, revision: hub.requests.queueRevision() });
    const attempts = () => {
      assert.throws(() => hub.requests.withdraw(item.id, ana, now()), { status: 409 });
      assert.throws(() => hub.requests.cancel(item.id, ana, 1), { status: 409 });
      assert.throws(() => hub.requests.replace(item.id, ana, { fileName: 'new.gcode', file: gcode('G2'), version: 1, message: 'new' }), { status: 409 });
      assert.throws(() => hub.requests.enqueue(item.id, ana, { version: 1 }), { status: 409 });
    };
    const start = hub.startRequest(item, { prepare: async () => { attempts(); return plan; }, send: () => gate.promise });
    await sleep(0);
    attempts();
    gate.reject(Object.assign(new Error('timeout'), { name: 'TimeoutError' }));
    await assert.rejects(start, { status: 504 });
    attempts();
    assert.deepEqual([hub.requests.get(item.id).version, hub.requests.get(item.id).queued], [1, true]);
    hub.dispatch.resolve(hub.dispatch.active('p').id, 'p', 'op', false);
    assert.equal(hub.requests.withdraw(item.id, ana, now()).queued, false);
    await assert.rejects(hub.startRequest(item), { status: 409 }, 'left the queue first');
    assert.throws(() => hub.dispatch.approved(item.id, 1), { status: 409 });
  } finally { hub.done(); }
});

test('the approved version is checked by its hash, also just before the print', async () => {
  const hub = setup();
  try {
    const item = hub.queued();
    const approved = hub.dispatch.approved(item.id, 1);
    assert.deepEqual([approved.sha256, approved.name, approved.known.colors[0].grams], [sha(gcode()), 'part.gcode', 10]);
    assert.throws(() => hub.dispatch.approved(item.id, 2), { status: 409 });
    let sent = false;
    await assert.rejects(hub.startRequest(item, {
      prepare: async () => { hub.db.prepare('UPDATE print_requests SET version = 2 WHERE id = ?').run(item.id); return plan; },
      send: async () => { sent = true; },
    }), { status: 409 });
    assert.equal(sent, false);
    hub.db.prepare('UPDATE print_requests SET version = 1, file_data = ? WHERE id = ?').run(gcode('tampered'), item.id);
    assert.throws(() => hub.dispatch.approved(item.id, 1), /doesn’t match the approved version/);
  } finally { hub.done(); }
});

test('which failures prove that nothing started', () => {
  const failed = (code) => Object.assign(new TypeError('fetch failed'), { cause: { code } });
  for (const err of [failed('ECONNREFUSED'), failed('EHOSTUNREACH'), { notStarted: true }]) assert.equal(surelyNotStarted(err), true);
  for (const err of [failed('ECONNRESET'), failed('UND_ERR_SOCKET'), Object.assign(new Error('x'), { name: 'TimeoutError' }), new Error('Printer did not respond')]) assert.equal(surelyNotStarted(err), false);
  assert.deepEqual(
    fileColors(Buffer.from('; filament_type = PLA;PETG;PLA\n; filament_colour = #FF0000;#00FF00;#0000FF\n; filament used [g] = 3, 0, 4.5\n'), 7.5),
    [{ index: 0, material: 'PLA', color: '#FF0000', grams: 3 }, { index: 2, material: 'PLA', color: '#0000FF', grams: 4.5 }]
  );
});

test('a new start of a file that just failed is a new entry in the job log', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-jobs-'));
  try {
    const jobs = new JobLog(dir);
    const at = (status, progress) => jobs.observe({ id: 'p', name: 'P', online: true, status, job: { file: 'part.gcode', progress } });
    at('printing', 1); at('error', 1);
    jobs.startedAnew = () => true;
    at('printing', 0);
    assert.equal(jobs.jobs.length, 2);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('version 22, and a 24 that missed this table, both reach the current schema', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dispatch-migration-'));
  try {
    let store = new ExpenseStore(dir);
    const schema = () => store.db.prepare("SELECT name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all();
    const version = () => store.db.prepare('PRAGMA user_version').get().user_version;
    const expected = schema(), latest = version();
    assert.ok(latest >= 24);
    const { id } = new PrintRequests(store.db).create(ana, { title: 'Kept', fileName: 'part.gcode', file: gcode() });
    const drop = 'DROP TABLE print_dispatch_events; DROP TABLE print_dispatches;';
    for (const undo of [`${drop} DROP TABLE request_forecasts; DROP TABLE cost_settings; DROP TABLE request_queue_log; PRAGMA user_version = 22;`, drop]) {
      store.db.exec(undo);
      store.db.close();
      store = new ExpenseStore(dir);
      assert.deepEqual(schema(), expected);
      assert.equal(version(), latest);
      assert.equal(new PrintRequests(store.db).get(id).title, 'Kept');
    }
    store.db.close();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

// ---- A real hub with a pretend Klipper printer ----------------------------------------

// `mode` decides how the printer answers a start; `uploads` keeps what it was sent.
async function klipper() {
  const fake = await fakeMoonraker({ startDuration: 0 });
  const [answer] = fake.server.listeners('request');
  fake.server.removeAllListeners('request');
  Object.assign(fake, { mode: 'ok', starts: 0, uploads: [] });
  fake.server.on('request', (req, res) => {
    if (req.url.startsWith('/server/files/upload')) {
      const chunks = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => fake.uploads.push(Buffer.concat(chunks).toString('latin1')));
    }
    if (req.url.startsWith('/printer/print/start')) {
      fake.starts++;
      if (fake.mode === 'drop') return req.socket.destroy();
      if (fake.mode === 'refuse') { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end('{"error":{"message":"SD busy"}}'); }
      if (fake.mode === 'slow') return setTimeout(() => answer(req, res), 400);
    }
    return answer(req, res);
  });
  return fake;
}

async function hubWithQueue() {
  const fake = await klipper();
  const hub = await startHub({ printers: [{ id: 'voron', name: 'Voron', type: 'moonraker', host: fake.host }] });
  const as = (cookie) => (p, options = {}) => hub.call(p, { cookie, ...options });
  const boss = as(hub.admin);
  const people = {};
  for (const [name, role] of [['oper', 'operator'], ['ana', 'member'], ['eve', 'member']]) {
    await boss('/api/users', { body: { username: name, password: `${name}-password`, role } });
    people[name] = as((await hub.call('/api/auth/login', { body: { username: name, password: `${name}-password` } })).cookie);
  }
  for (let i = 0; i < 50 && !(await boss('/api/printers')).data[0]?.online; i++) await sleep(100);
  const roll = (await boss('/api/spools', { body: { printerId: 'voron', slot: 0, material: 'PLA' } })).data;
  const ask = async (title, file) => {
    const { data } = await people.ana('/api/print-requests', { body: { title, notes: '', fileName: 'part.gcode', fileBase64: file.toString('base64') } });
    const done = await people.oper(`/api/print-requests/${data.id}/decision`, { body: { decision: 'approved', reason: '', version: 1, enqueue: true, cost: { pending: true } } });
    assert.equal(done.data.queued, true, JSON.stringify([data, done.data]));
    return data.id;
  };
  const body = (id, version = 1) => ({ request: { id, version }, mapping: { 0: 0 }, confirmedRolls: { 0: roll.id } });
  const queue = async () => (await people.oper('/api/print-requests/queue')).data.items.map((i) => i.id);
  const until = async (check) => { for (let i = 0; i < 60; i++) { if (await check()) return true; await sleep(50); } return false; };
  return { hub, fake, boss, ...people, roll, ask, body, queue, until, stop: async (options) => { await hub.stop(options); fake.server.close(); } };
}
const PRINT = '/api/printers/voron/print', DISPATCH = '/api/printers/voron/dispatch';

test('a queued request prints its approved bytes, once, and leaves the queue', async () => {
  const t = await hubWithQueue();
  try {
    const mine = await t.ask('Mine', gcode('; approved bytes')), same = await t.ask('Same name', gcode('; other bytes'));
    const prepared = await t.oper('/api/printers/voron/request-file', { body: { id: mine, version: 1 } });
    assert.deepEqual([prepared.status, prepared.data.file], [200, 'part.gcode']);
    const options = (await t.oper(`/api/printers/voron/print-options?request=${mine}&version=1`)).data;
    assert.deepEqual([options.colors[0].material, options.colors[0].grams, options.slots[0].roll.id], ['PLA', 10, t.roll.id]);
    // Another file takes the name between the dialog and the start.
    await t.oper('/api/printers/voron/request-file', { body: { id: same, version: 1 } });
    assert.match(t.fake.uploads.at(-1), /other bytes/);

    assert.equal((await t.oper(PRINT, { body: t.body(mine, 2) })).status, 409);
    assert.equal((await t.oper(PRINT, { body: { ...t.body(mine), confirmedRolls: { 0: 'old-roll' } } })).status, 400);
    assert.deepEqual([t.fake.starts, await t.queue()], [0, [mine, same]]);
    t.fake.mode = 'slow';
    // A double click, and someone else at the same time.
    const answers = await Promise.all([t.oper(PRINT, { body: t.body(mine) }), t.oper(PRINT, { body: t.body(mine) }), t.boss(PRINT, { body: t.body(same) })]);
    assert.deepEqual(answers.map((a) => a.status).sort(), [200, 409, 409]);
    assert.equal(t.fake.starts, 1);
    const [winner, waiting] = answers[2].status === 200 ? [same, mine] : [mine, same];
    assert.match(t.fake.uploads.at(-1), winner === mine ? /approved bytes/ : /other bytes/);
    assert.deepEqual(await t.queue(), [waiting]);
    assert.ok(await t.until(async () => (await t.boss('/api/jobs')).data.length), 'the print is logged');
    assert.equal((await t.oper(PRINT, { body: t.body(waiting) })).status, 400, 'the printer is busy');
  } finally { await t.stop(); }
});

test('who may start: print:start on that printer, and access to the request', async () => {
  const t = await hubWithQueue();
  try {
    const id = await t.ask('Part', gcode());
    for (const path of [PRINT, '/api/printers/voron/request-file', DISPATCH]) assert.equal((await t.ana(path, { body: t.body(id) })).status, 403, path);
    assert.equal((await t.ana(DISPATCH)).status, 403);
    // Someone who may start prints but only sees their own requests.
    const eve = (await t.boss('/api/users')).data.find((u) => u.username === 'eve');
    const claims = { ...eve.permissions.claims, 'printers:view': 'all', 'printers:files': 'all', 'print:start': 'all' };
    const changed = await t.boss(`/api/users/${eve.id}`, { method: 'PATCH', body: { permissions: { ...eve.permissions, claims } } });
    assert.equal(changed.status, 200, JSON.stringify(changed.data));
    assert.equal((await t.eve(DISPATCH)).status, 200, 'eve can start prints');
    assert.equal((await t.eve(PRINT, { body: t.body(id) })).status, 404);
    assert.equal((await t.eve(`/api/printers/voron/print-options?request=${id}&version=1`)).status, 404);
    assert.equal((await t.oper('/api/printers/other/print', { body: t.body(id) })).status, 404);
    assert.equal(t.fake.starts, 0);
  } finally { await t.stop(); }
});

test('a lost answer blocks the printer, also after a restart, until someone checks it', async () => {
  let t = await hubWithQueue();
  let again = null;
  try {
    const id = await t.ask('Part', gcode());
    t.fake.mode = 'refuse';
    const refused = await t.oper(PRINT, { body: t.body(id) });
    assert.deepEqual([refused.status, refused.data.error], [400, 'SD busy']);
    assert.equal((await t.oper(DISPATCH)).data, null);
    t.fake.mode = 'drop';
    assert.equal((await t.oper(PRINT, { body: t.body(id) })).status, 504);
    t.fake.mode = 'ok';
    assert.equal((await t.oper(PRINT, { body: t.body(id) })).status, 409);
    assert.equal(t.fake.starts, 2, 'never tried again by itself');
    assert.deepEqual(await t.queue(), [id]);
    assert.equal((await t.ana(`/api/print-requests/${id}/cancel`, { body: { version: 1 } })).status, 409);

    await t.hub.stop({ keep: true });
    again = await startHub({ dir: t.hub.dir, printers: [{ id: 'voron', name: 'Voron', type: 'moonraker', host: t.fake.host }] });
    const { cookie } = await again.call('/api/auth/login', { body: { username: 'oper', password: 'oper-password' } });
    const oper = (p, options = {}) => again.call(p, { cookie, ...options });
    assert.ok(await t.until(async () => (await oper('/api/printers')).data[0]?.online));
    const start = (await oper(DISPATCH)).data;
    assert.deepEqual([start.fileName, start.by, start.state], ['part.gcode', 'oper', 'uncertain']);
    assert.equal((await oper(DISPATCH, { body: { id: start.id } })).status, 400);
    assert.equal((await oper(DISPATCH, { body: { id: start.id, started: false } })).status, 200);
    assert.equal((await oper(PRINT, { body: t.body(id) })).status, 200);
    assert.deepEqual((await oper('/api/print-requests/queue')).data.items, []);
  } finally {
    if (again) { await again.stop(); t.fake.server.close(); } else await t.stop();
  }
});

test('a plain print of a library file needs no request', async () => {
  const t = await hubWithQueue();
  try {
    const upload = await fetch(`${t.hub.base}/api/printers/voron/upload?name=plain.gcode`, { method: 'POST', headers: { Origin: t.hub.base, Cookie: t.hub.admin }, body: gcode('; plain') });
    assert.equal(upload.status, 200);
    const body = { file: 'plain.gcode', mapping: { 0: 0 }, confirmedRolls: { 0: t.roll.id } };
    assert.equal((await t.oper(PRINT, { body })).status, 200);
    assert.ok(await t.until(async () => (await t.boss('/api/jobs')).data[0]?.file === 'plain.gcode'));
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(path.join(t.hub.dir, 'data', 'kobra-x.sqlite'), { readOnly: true });
    const row = db.prepare('SELECT * FROM print_dispatches').get();
    db.close();
    const job = (await t.boss('/api/jobs')).data[0];
    assert.deepEqual([row.state, row.request_id, row.job_id, row.file_sha256], ['started', null, job.id, sha(gcode('; plain'))]);
    assert.deepEqual(JSON.parse(row.plan).map((c) => [c.slot, c.rollId, c.material, c.balanceGrams]), [[0, t.roll.id, 'PLA', 1000]]);
  } finally { await t.stop(); }
});

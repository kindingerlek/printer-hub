// Settings → Printers API on a real hub process: node --test
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { fakeMoonraker } = require('./fake-printers');

const freePort = () => new Promise((resolve) => { const s = net.createServer().listen(0, () => { const { port } = s.address(); s.close(() => resolve(port)); }); });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Starts a hub with its own data dir and config; resolves once it prints its setup code.
async function startHub(config) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-test-'));
  const configPath = path.join(dir, 'config.json');
  fs.writeFileSync(configPath, JSON.stringify({ pollIntervalMs: 200, ...config }));
  const port = await freePort();
  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js'), '--config', configPath], {
    env: { ...process.env, PORT: String(port), DATA_DIR: path.join(dir, 'data'), SLICER_URL: '' },
  });
  let log = '';
  const code = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`hub didn't start:\n${log}`)), 10000);
    child.stdout.on('data', (d) => {
      log += d;
      const m = /setup code (\S+)/.exec(log);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    child.stderr.on('data', (d) => { log += d; });
  });
  const base = `http://127.0.0.1:${port}`;
  let cookie = '';
  const call = async (p, { method, body, as } = {}) => {
    const res = await fetch(base + p, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { Origin: base, ...(body ? { 'Content-Type': 'application/json' } : {}), Cookie: as ?? cookie },
      body: body ? JSON.stringify(body) : undefined,
    });
    const set = res.headers.get('set-cookie');
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data, cookie: set ? set.split(';')[0] : null };
  };
  const r = await call('/api/auth/setup', { body: { code, username: 'admin', password: 'admin-password-1' } });
  cookie = r.cookie;
  return { dir, call, stop: () => { child.kill(); fs.rmSync(dir, { recursive: true, force: true }); } };
}

test('existing config printers are imported once, keeping their ids', async () => {
  const hub = await startHub({ printers: [
    { id: 'ad5m', name: 'Adventurer 5M', type: 'mock' },
    { id: 'gone', name: 'Unset', type: 'moonraker', host: '' }, // address from an unset env var
  ] });
  try {
    const { data } = await hub.call('/api/printer-setup');
    assert.deepEqual(data.map((p) => p.id), ['ad5m']);
    assert.ok(fs.existsSync(path.join(hub.dir, 'data', 'printers.json')));
  } finally { hub.stop(); }
});

test('add, test, mask secrets, edit and remove a printer', async () => {
  const fake = await fakeMoonraker({ apiKey: 'sekrit' });
  const hub = await startHub({ printers: [] });
  try {
    let r = await hub.call('/api/printers');
    assert.deepEqual(r.data, []);

    r = await hub.call('/api/printer-setup/types');
    assert.deepEqual(r.data.map((t) => t.type), ['moonraker', 'octoprint', 'prusalink', 'flashforge', 'anycubic', 'mock']);
    assert.ok(r.data.find((t) => t.type === 'moonraker').fields.some((f) => f.key === 'apiKey' && f.type === 'password'));

    // Test before saving: a good printer, a wrong key, and a dead address.
    r = await hub.call('/api/printer-setup/test', { body: { type: 'moonraker', name: 'Voron', host: fake.host, apiKey: 'sekrit' } });
    assert.equal(r.data.ok, true, JSON.stringify(r.data));
    assert.equal(r.data.firmware, 'v0.12.0');
    r = await hub.call('/api/printer-setup/test', { body: { type: 'moonraker', name: 'Voron', host: fake.host, apiKey: 'nope' } });
    assert.equal(r.data.ok, false);
    r = await hub.call('/api/printer-setup/test', { body: { type: 'moonraker', name: 'Voron', host: '127.0.0.1:1' } });
    assert.equal(r.data.ok, false);
    assert.ok(r.data.error);

    // Validation.
    r = await hub.call('/api/printer-setup', { body: { type: 'moonraker', name: 'Voron' } });
    assert.match(r.data.error, /Address is required/);
    r = await hub.call('/api/printer-setup', { body: { type: 'nope', name: 'X', host: 'x' } });
    assert.match(r.data.error, /Pick a printer type/);
    r = await hub.call('/api/printer-setup', { body: { type: 'moonraker', name: 'X', host: 'bad host!' } });
    assert.match(r.data.error, /Address should be/);

    // Add: secret masked in replies, printer goes live.
    r = await hub.call('/api/printer-setup', { body: { type: 'moonraker', name: 'Voron 2.4', host: fake.host, apiKey: 'sekrit', slicer: { vendor: 'Voron', machine: 'Voron 2.4 350 0.4 nozzle' } } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.id, 'voron-2-4');
    assert.equal(r.data.apiKey, undefined);
    assert.equal(r.data.apiKeySet, true);
    let state;
    for (let i = 0; i < 30 && !state?.online; i++) { await sleep(100); state = (await hub.call('/api/printers')).data[0]; }
    assert.equal(state.online, true);
    assert.equal(state.status, 'idle');

    // A second printer with the same name gets its own id.
    r = await hub.call('/api/printer-setup', { body: { type: 'mock', name: 'Voron 2.4' } });
    assert.equal(r.data.id, 'voron-2-4-2');

    // Edit with the key left blank keeps it (the printer stays online).
    r = await hub.call('/api/printer-setup/voron-2-4', { method: 'PATCH', body: { name: 'Big Voron', host: fake.host, apiKey: '' } });
    assert.equal(r.data.name, 'Big Voron');
    assert.equal(r.data.apiKeySet, true);
    assert.deepEqual(r.data.slicer, { vendor: 'Voron', machine: 'Voron 2.4 350 0.4 nozzle' });
    for (let i = 0; i < 30; i++) { await sleep(100); state = (await hub.call('/api/printers')).data.find((p) => p.id === 'voron-2-4'); if (state?.online && state.name === 'Big Voron') break; }
    assert.equal(state.name, 'Big Voron');
    assert.equal(state.online, true);
    const stored = JSON.parse(fs.readFileSync(path.join(hub.dir, 'data', 'printers.json'), 'utf8'));
    assert.equal(stored.find((p) => p.id === 'voron-2-4').apiKey, 'sekrit');

    // Only admins.
    await hub.call('/api/users', { body: { username: 'oper', password: 'operator-pass', role: 'operator' } });
    const op = (await hub.call('/api/auth/login', { body: { username: 'oper', password: 'operator-pass' }, as: '' })).cookie;
    r = await hub.call('/api/printer-setup', { as: op });
    assert.equal(r.status, 403);
    r = await hub.call('/api/printer-setup', { as: op, body: { type: 'mock', name: 'Sneaky' } });
    assert.equal(r.status, 403);

    // Remove.
    r = await hub.call('/api/printer-setup/voron-2-4', { method: 'DELETE' });
    assert.equal(r.data.ok, true);
    r = await hub.call('/api/printers');
    assert.deepEqual(r.data.map((p) => p.id), ['voron-2-4-2']);
  } finally {
    hub.stop();
    fake.server.close();
  }
});

test('Clear: a finished print is cleared on the printer and shown as ready', async () => {
  const fake = await fakeMoonraker();
  Object.assign(fake.p, { state: 'complete', filename: 'cube.gcode', progress: 1, duration: 600 });
  const hub = await startHub({ printers: [{ id: 'voron', name: 'Voron', type: 'moonraker', host: fake.host }] });
  const state = async () => (await hub.call('/api/printers')).data[0];
  try {
    let s;
    for (let i = 0; i < 30 && s?.status !== 'completed'; i++) { await sleep(100); s = await state(); }
    assert.equal(s.status, 'completed');
    assert.equal(s.job.file, 'cube.gcode');

    let r = await hub.call('/api/printers/voron/clear', { body: {} });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.ok(fake.p.gcode.includes('SDCARD_RESET_FILE'), 'the printer was told');
    // This fake doesn't reset itself, so this is the hub's own "cleared" view.
    s = await state();
    assert.equal(s.status, 'idle');
    assert.equal(s.job, null);
    await sleep(500); // still cleared after more polls of the unchanged printer
    assert.equal((await state()).status, 'idle');

    r = await hub.call('/api/printers/voron/clear', { body: {} });
    assert.equal(r.status, 400);
    assert.match(r.data.error, /no finished print/);

    // A new print ends the cleared view.
    Object.assign(fake.p, { state: 'printing', filename: 'next.gcode', progress: 0.3 });
    for (let i = 0; i < 30 && s?.status !== 'printing'; i++) { await sleep(100); s = await state(); }
    assert.equal(s.status, 'printing');
    assert.equal(s.job.file, 'next.gcode');
  } finally {
    hub.stop();
    fake.server.close();
  }
});

test('Camera crop: saved alone, shown in live state, admins only', async () => {
  const fake = await fakeMoonraker({ apiKey: 'k' });
  const hub = await startHub({ printers: [{ id: 'voron', name: 'Voron', type: 'moonraker', host: fake.host, apiKey: 'k' }] });
  const state = async () => (await hub.call('/api/printers')).data[0];
  try {
    for (let i = 0; i < 30 && !(await state())?.online; i++) await sleep(100);
    let r = await hub.call('/api/printer-setup/voron', { method: 'PATCH', body: { cameraCrop: { x: 0.2, y: 0.3, w: 0.5, h: 0.4 } } });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.cameraCrop, { x: 0.2, y: 0.3, w: 0.5, h: 0.4 });
    assert.equal(r.data.host, fake.host, 'other settings kept');
    assert.equal(r.data.apiKeySet, true);
    const s = await state();
    assert.deepEqual(s.cameraCrop, { x: 0.2, y: 0.3, w: 0.5, h: 0.4 });
    assert.equal(s.online, true, 'still connected (no restart for a crop)');

    r = await hub.call('/api/printer-setup/voron', { method: 'PATCH', body: { cameraCrop: null } });
    assert.equal(r.data.cameraCrop, undefined);
    assert.equal((await state()).cameraCrop, null);

    await hub.call('/api/users', { body: { username: 'oper', password: 'operator-pass', role: 'operator' } });
    const op = (await hub.call('/api/auth/login', { body: { username: 'oper', password: 'operator-pass' }, as: '' })).cookie;
    r = await hub.call('/api/printer-setup/voron', { method: 'PATCH', body: { cameraCrop: { x: 0, y: 0, w: 0.5, h: 0.5 } }, as: op });
    assert.equal(r.status, 403);
  } finally {
    hub.stop();
    fake.server.close();
  }
});

test('language preference is private to each account and persists', async () => {
  const hub = await startHub({ printers: [] });
  try {
    await hub.call('/api/users', { body: { username: 'watcher', password: 'viewer-password', role: 'viewer' } });
    const viewer = (await hub.call('/api/auth/login', { body: { username: 'watcher', password: 'viewer-password' }, as: '' })).cookie;
    assert.equal((await hub.call('/api/auth/me', { as: viewer })).data.user.locale, 'en');
    assert.equal((await hub.call('/api/auth/locale', { method: 'PATCH', body: { locale: 'pt-BR' }, as: viewer })).data.user.locale, 'pt-BR');
    assert.equal((await hub.call('/api/auth/me', { as: viewer })).data.user.locale, 'pt-BR');
    assert.equal((await hub.call('/api/auth/me')).data.user.locale, 'en');
    assert.equal((await hub.call('/api/auth/locale', { method: 'PATCH', body: { locale: 'invalid' }, as: viewer })).status, 400);
    assert.equal((await hub.call('/api/auth/locale', { method: 'PATCH', body: { locale: 'en' }, as: '' })).status, 401);
    const saved = JSON.parse(fs.readFileSync(path.join(hub.dir, 'data', 'auth.json')));
    assert.equal(saved.users.find((u) => u.username === 'watcher').locale, 'pt-BR');
  } finally { hub.stop(); }
});

test('simulated print requires compatible loaded rolls for every model color', async () => {
  const hub = await startHub({ printers: [{ id: 'sim', name: 'Sim', type: 'mock', multiColor: true }] });
  try {
    let options;
    for (let i = 0; i < 30; i++) {
      const state = (await hub.call('/api/printers')).data[0];
      if (state?.online) break;
      await sleep(100);
    }
    options = (await hub.call('/api/printers/sim/print-options?file=benchy.gcode')).data;
    assert.equal(options.colors.length, 2);
    assert.equal(options.slots.length, 4);
    assert.equal(options.slots[0].roll, null);
    let confirmedRolls = {};
    const start = () => hub.call('/api/printers/sim/print', { body: { file: 'benchy.gcode', mapping: { 0: 1, 1: 0 }, confirmedRolls } });
    assert.equal((await start()).status, 400);
    assert.equal((await hub.call('/api/printers')).data[0].status, 'idle');
    await hub.call('/api/spools', { body: { printerId: 'sim', slot: 0, material: 'PLA' } });
    await hub.call('/api/spools', { body: { printerId: 'sim', slot: 1, material: 'PETG' } });
    assert.equal((await start()).status, 400);
    assert.equal((await hub.call('/api/printers')).data[0].status, 'idle');
    await hub.call('/api/spools', { body: { printerId: 'sim', slot: 1, material: 'PLA' } });
    options = (await hub.call('/api/printers/sim/print-options?file=benchy.gcode')).data;
    assert.equal(options.slots.find((s) => s.index === 1).roll.material, 'PLA');
    assert.equal((await start()).status, 400, 'must confirm current roll IDs');
    confirmedRolls = { 0: options.slots.find((s) => s.index === 1).roll.id, 1: options.slots.find((s) => s.index === 0).roll.id };
    assert.equal((await start()).status, 200);
    assert.equal((await hub.call('/api/printers')).data[0].status, 'preparing');
  } finally { hub.stop(); }
});

test('simulated print consumption requires review and sends at most one debit', async () => {
  const calls = [];
  const fake = http.createServer((req, res) => {
    const reply = (obj) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.method === 'PUT' && req.url === '/api/v1/spool/11/use') {
      let body = '';
      req.on('data', (chunk) => { body += chunk; });
      req.on('end', () => { calls.push(JSON.parse(body)); reply({ id: 11 }); });
    } else if (req.url === '/api/v1/setting/currency') reply({ value: '"BRL"' });
    else if (req.url === '/api/v1/spool/11') reply({ id: 11, initial_weight: 1000, remaining_weight: 900, filament: { material: 'PLA', density: 1.24, diameter: 1.75 } });
    else { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const hub = await startHub({ spoolmanUrl: `http://127.0.0.1:${fake.address().port}`, printers: [{ id: 'sim', name: 'Sim', type: 'mock', multiColor: true, speed: 1 }] });
  try {
    for (let i = 0; i < 40 && !(await hub.call('/api/printers')).data[0]?.online; i++) await sleep(100);
    const bound = await hub.call('/api/spools', { body: { printerId: 'sim', slot: 0, spoolmanId: 11 } });
    assert.equal(bound.status, 200);
    const start = await hub.call('/api/printers/sim/print', { body: { file: 'calibration_cube.gcode', mapping: { 0: 0 }, confirmedRolls: { 0: bound.data.id } } });
    assert.equal(start.status, 200);
    let job;
    for (let i = 0; i < 100; i++) {
      job = (await hub.call('/api/jobs')).data[0];
      if (job) break;
      await sleep(100);
    }
    assert.ok(job, 'simulated job observed');
    const base = `/api/jobs/${job.id}`;
    assert.equal((await hub.call(`${base}/spool-debits`, { body: { spoolId: 11, grams: 5, reason: 'weighed test', confirmed: true, soleWriter: true } })).status, 400);
    let telemetry;
    for (let i = 0; i < 120; i++) {
      telemetry = (await hub.call(`${base}/filament-telemetry`)).data;
      if (telemetry.latest) break;
      await sleep(100);
    }
    assert.equal(telemetry.source, 'mock.supplies_usage');
    assert.equal(telemetry.verified, false);
    assert.equal(calls.length, 0, 'telemetry never writes to Spoolman');
    await hub.call('/api/printers/sim/cancel', { body: {} });
    for (let i = 0; i < 40; i++) {
      job = (await hub.call('/api/jobs')).data.find((item) => item.id === job.id);
      if (job?.outcome === 'cancelled') break;
      await sleep(100);
    }
    assert.equal(job.outcome, 'cancelled');
    assert.equal((await hub.call(`${base}/spool-debits`, { body: { spoolId: 11, grams: 5, reason: 'weighed test', confirmed: true, soleWriter: true } })).status, 201);
    assert.equal(calls.length, 0);
    const sent = await hub.call(`${base}/spool-debits/11/send`, { body: {} });
    assert.equal(sent.data[0].status, 'applied');
    assert.deepEqual(calls, [{ use_weight: 5 }]);
    assert.equal((await hub.call(`${base}/spool-debits/11/send`, { body: {} })).status, 409);
    assert.equal(calls.length, 1);
    assert.equal((await hub.call(`${base}`, { method: 'DELETE' })).status, 400);
  } finally { hub.stop(); await new Promise((resolve) => fake.close(resolve)); }
});

test('simulated single filament shortage is blocked and multi-filament shortage requires current confirmation', async () => {
  const hub = await startHub({ printers: [{ id: 'sim', name: 'Sim', type: 'mock', multiColor: true }] });
  try {
    for (let i = 0; i < 30 && !(await hub.call('/api/printers')).data[0]?.online; i++) await sleep(100);
    const a = (await hub.call('/api/spools', { body: { printerId: 'sim', slot: 0, material: 'PLA', remainingGrams: 5 } })).data;
    const b = (await hub.call('/api/spools', { body: { printerId: 'sim', slot: 1, material: 'PLA', remainingGrams: 20 } })).data;
    const single = await hub.call('/api/printers/sim/print', { body: { file: 'calibration_cube.gcode', mapping: { 0: 0 }, confirmedRolls: { 0: a.id }, confirmedShortages: [{ slot: 0, rollId: a.id, requiredGrams: 8, remainingGrams: 5 }] } });
    assert.equal(single.status, 400);
    assert.match(single.data.error, /does not have enough/);
    const multi = { file: 'benchy.gcode', mapping: { 0: 0, 1: 1 }, confirmedRolls: { 0: a.id, 1: b.id } };
    assert.equal((await hub.call('/api/printers/sim/print', { body: multi })).status, 400);
    const stale = { ...multi, confirmedShortages: [{ slot: 0, rollId: a.id, requiredGrams: 12, remainingGrams: 6 }] };
    assert.equal((await hub.call('/api/printers/sim/print', { body: stale })).status, 400);
    assert.equal((await hub.call('/api/printers')).data[0].status, 'idle');
    const confirmed = { ...multi, confirmedShortages: [{ slot: 0, rollId: a.id, requiredGrams: 12, remainingGrams: 5 }] };
    assert.equal((await hub.call('/api/printers/sim/print', { body: confirmed })).status, 200);
  } finally { hub.stop(); }
});

test('an account can upload, retrieve and remove its profile photo', async () => {
  const hub = await startHub({ printers: [] });
  try {
    const change = (photo) => hub.call('/api/auth/avatar', { method: 'PATCH', body: { photo } });
    assert.equal((await change('invalid')).status, 400);
    const result = await change(Buffer.from([255, 216, 255, 217]).toString('base64'));
    assert.equal(result.status, 200);
    const url = result.data.user.avatarUrl;
    assert.equal((await hub.call('/api/auth/me')).data.user.avatarUrl, url);
    assert.equal((await hub.call(url)).status, 200);
    assert.equal((await hub.call(url, { as: '' })).status, 401);
    assert.equal((await change(null)).data.user.avatarUrl, null);
    assert.equal((await hub.call(url)).status, 404);
  } finally { hub.stop(); }
});

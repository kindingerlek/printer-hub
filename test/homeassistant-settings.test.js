// Settings → Home Assistant: who may change it, what happens to the password,
// and that changes reach the broker without a restart.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { startHub } = require('./start-hub');
const { fakeBroker, until } = require('./fake-broker');
const { PRESETS, grant, revoke } = require('../lib/permissions');

const URL = '/api/home-assistant';
const PASSWORD = 'broker-secret-1';
const pauseConfig = 'homeassistant/button/printer_hub_sim/pause/config';
const statusConfig = 'homeassistant/sensor/printer_hub_sim/status/config';

async function signIn(hub, username, claims, printers = 'all') {
  const password = 'a-long-password';
  const made = await hub.call('/api/users', { cookie: hub.admin, body: { username, password, role: 'member', permissions: { claims, printers } } });
  assert.ok(made.status < 300, JSON.stringify(made.data));
  return (await hub.call('/api/auth/login', { body: { username, password } })).cookie;
}

test('set up in the browser: publishes at once, survives a restart, and cleans up when turned off', async () => {
  const broker = await fakeBroker();
  let hub = await startHub();
  try {
    const put = (body) => hub.call(URL, { method: 'PUT', cookie: hub.admin, body });
    const off = (await hub.call(URL, { cookie: hub.admin })).data;
    assert.deepEqual([off.managed, off.status.state, off.settings.enabled], [false, 'off', false]);

    const saved = await put({ enabled: true, url: broker.url, username: 'hub', password: PASSWORD, controls: true });
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    assert.equal(saved.data.settings.passwordSet, true);
    // No browser has the live stream open here.
    await until(() => broker.get(pauseConfig) && broker.get('printer-hub/sim/state'));
    assert.equal(broker.connects[0].password.toString(), PASSWORD);
    const shown = await hub.call(URL, { cookie: hub.admin });
    assert.equal(shown.data.status.state, 'connected');
    assert.equal(JSON.stringify(shown.data).includes(PASSWORD), false);
    const file = path.join(hub.dir, 'data', 'home-assistant.json');
    assert.equal(fs.statSync(file).mode & 0o077, 0, 'only the hub can read the file');

    // Turning the buttons off takes them away; the blank password is kept.
    assert.equal((await put({ controls: false, password: '' })).status, 200);
    await until(() => broker.get(pauseConfig) === undefined && broker.get('printer-hub/status') === 'online');
    assert.equal(broker.connects.at(-1).password.toString(), PASSWORD);

    // Status changes arrive while nobody is watching.
    const before = broker.published.length;
    await hub.call('/api/printers/sim/light', { cookie: hub.admin, body: { on: true } });
    assert.equal((await put({ base: 'garage/hub' })).status, 200);
    await until(() => broker.get('garage/hub/sim/state') && broker.get('printer-hub/sim/state') === undefined);
    assert.ok(broker.published.length > before);

    const { dir } = hub;
    await hub.stop({ keep: true });
    broker.retained.clear();
    hub = { ...(await startHub({ dir })), admin: hub.admin };
    await until(() => broker.get(statusConfig), 5000);

    assert.equal((await put({ enabled: false })).data.status.state, 'off');
    await until(() => ![...broker.retained.keys()].some((topic) => topic.includes('sim') || topic.startsWith('garage')));
  } finally {
    await hub.stop();
    await broker.close();
  }
});

test('a saved password never goes to another broker or user', async () => {
  const [broker, other] = [await fakeBroker(), await fakeBroker()];
  const hub = await startHub();
  try {
    const send = (body, test = false) =>
      hub.call(test ? `${URL}/test` : URL, { method: test ? 'POST' : 'PUT', cookie: hub.admin, body });
    assert.equal((await send({ enabled: true, url: broker.url, username: 'hub', password: PASSWORD })).status, 200);
    assert.equal((await send({}, true)).status, 200);
    for (const test of [true, false])
      for (const change of [{ url: other.url }, { username: 'someone' }])
        assert.match((await send(change, test)).data.error, /Enter the password again/);
    assert.equal(other.connects.length, 0);
    assert.equal((await send({ url: other.url, password: 'new' }, true)).status, 200);
    assert.equal(other.published.length, 0, 'a test publishes nothing');
  } finally {
    await hub.stop();
    await broker.close();
    await other.close();
  }
});

test('refuses bad settings and explains a failed connection', async () => {
  const hub = await startHub();
  const broker = await fakeBroker();
  await broker.close();
  try {
    const put = (body) => hub.call(URL, { method: 'PUT', cookie: hub.admin, body });
    for (const body of [
      { enabled: true },
      { enabled: true, url: 'http://broker' },
      { enabled: true, url: 'mqtt://hub:pw@broker' },
      { url: 'mqtt://broker', base: 'hub/#' },
      { url: 'mqtt://broker', prefix: 'a b' },
      { url: 'mqtt://broker', hubUrl: 'javascript:alert(1)' },
    ])
      assert.equal((await put(body)).status, 400, JSON.stringify(body));
    const failed = await hub.call(`${URL}/test`, { cookie: hub.admin, body: { url: broker.url } });
    assert.match(failed.data.error, /refused the connection/);
    assert.ok(hub.alive());
  } finally {
    await hub.stop();
  }
});

test('needs its own permission, every printer, and print control for the buttons', async () => {
  const hub = await startHub();
  const broker = await fakeBroker();
  try {
    const claims = grant(PRESETS.member.claims, 'homeassistant:manage');
    const plain = await signIn(hub, 'plain', PRESETS.operator.claims);
    const some = await signIn(hub, 'some', claims, ['sim']);
    const manager = await signIn(hub, 'manager', claims);
    const noCancel = await signIn(hub, 'nocancel', revoke({ ...PRESETS.operator.claims, 'homeassistant:manage': 'all' }, 'print:cancel'));
    const full = await signIn(hub, 'full', { ...PRESETS.operator.claims, 'homeassistant:manage': 'all' });
    const put = (cookie, body) => hub.call(URL, { method: 'PUT', cookie, body: { enabled: true, url: broker.url, ...body } });
    assert.equal((await hub.call(URL, { cookie: plain })).status, 403);
    assert.equal((await put(plain)).status, 403);
    assert.equal((await put(some)).status, 403);
    assert.equal((await hub.call(`${URL}/test`, { cookie: some, body: { url: broker.url } })).status, 403);
    assert.equal((await put(manager, { controls: true })).status, 403);
    assert.equal((await put(noCancel, { controls: true })).status, 403);
    assert.equal((await put(manager)).status, 200);
    assert.equal((await put(full, { controls: true })).status, 200);
    // Buttons already on: moving them elsewhere needs the same.
    assert.equal((await put(manager, { base: 'mine' })).status, 403);
    assert.equal((await put(manager, { enabled: false })).status, 200);
  } finally {
    await hub.stop();
    await broker.close();
  }
});

test('environment variables win and lock the page', async () => {
  const broker = await fakeBroker();
  const hub = await startHub({ env: { HA_MQTT_URL: broker.url.replace('mqtt://', 'mqtt://hub:in-url@'), HA_MQTT_PASSWORD: PASSWORD } });
  try {
    const { data } = await hub.call(URL, { cookie: hub.admin });
    assert.equal(data.managed, true);
    assert.equal(/in-url/.test(JSON.stringify(data)) || JSON.stringify(data).includes(PASSWORD), false);
    assert.equal((await hub.call(URL, { method: 'PUT', cookie: hub.admin, body: { enabled: false } })).status, 409);
  } finally {
    await hub.stop();
    await broker.close();
  }
});

// Power and automation buttons that call Home Assistant (lib/home-actions.js).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const http = require('node:http');
const path = require('node:path');
const { HomeActions } = require('../lib/home-actions');
const { fakeHomeAssistant } = require('./fake-home-assistant');
const { startHub } = require('./start-hub');
const { fakeBroker, until, quiet } = require('./fake-broker');

const URL_ = '/api/home-assistant/actions';

// A stand-in for Home Assistant's webhooks.
async function fakeHome() {
  const calls = [];
  const home = { calls, status: 200 };
  const server = http.createServer((req, res) => {
    let text = '';
    req.on('data', (d) => { text += d; });
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, body: JSON.parse(text) });
      res.writeHead(home.status, home.status === 302 ? { Location: '/elsewhere' } : {}).end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  home.url = `http://127.0.0.1:${server.address().port}/api/webhook/secret-id`;
  home.close = () => new Promise((resolve) => { server.closeAllConnections(); server.close(resolve); });
  return home;
}

function setup(over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-actions-'));
  const state = { id: 'p', name: 'P', online: true, status: 'printing', job: { file: 'a.gcode' }, temps: { nozzle: { cur: 210 } } };
  const sent = [];
  const opts = {
    printer: (id) => (id === 'p' ? state : undefined),
    openFile: () => over.open,
    publish: async (topic, payload) => { if (over.broken) throw new Error('The broker did not answer'); sent.push(`${topic} ${payload}`); },
    mayPowerOff: () => over.allowed !== false,
    changed() {}, log: quiet, settleMs: 1000, retryMs: 1000, retries: 2,
  };
  const make = () => new HomeActions(dir, opts);
  const actions = make();
  actions.configure({ power: { p: { via: 'mqtt', target: 'plug/set' } }, automations: [] });
  // One printer update at a given time.
  const at = async (now, patch, on = actions) => { Object.assign(state, patch); on.observe(state, now); await on.pending; };
  return { actions, make, state, sent, at, over, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const cool = { nozzle: { cur: 40 } };

test('turning off during a print needs a confirmation, also when the printer stopped answering', async () => {
  const s = setup();
  try {
    await assert.rejects(s.actions.off('p'), { status: 409 });
    await assert.rejects(s.actions.off('p', { confirm: 'yes' }), { status: 409 });
    for (const status of ['preparing', 'heating', 'pausing', 'paused', 'cancelling', 'busy']) {
      s.state.status = status;
      await assert.rejects(s.actions.off('p'), { status: 409 }, status);
    }
    Object.assign(s.state, { online: false, status: 'offline' });
    s.over.open = 'a.gcode';
    await assert.rejects(s.actions.off('p'), { status: 409 });
    assert.deepEqual(s.sent, []);
    await s.actions.off('p', { confirm: true });
    s.over.open = undefined;
    await s.actions.off('p');
    assert.deepEqual(s.sent, ['plug/set OFF', 'plug/set OFF']);
  } finally { s.done(); }
});

test('after the print: waits for the end and a cool nozzle, once, also across a restart', async () => {
  const s = setup();
  try {
    s.actions.schedule('p', 'u');
    await s.at(0, { status: 'printing' });
    await s.at(1000, { status: 'idle' }); // a blip between stages
    await s.at(1500, { status: 'printing' });
    const again = s.make();
    await s.at(5000, { status: 'completed' }, again);
    await s.at(9000, {}, again);
    assert.deepEqual(s.sent, [], 'still hot');
    await s.at(9500, { online: false, status: 'offline', temps: cool }, again);
    assert.deepEqual(s.sent, [], 'no answer from the printer');
    await s.at(10000, { online: true, status: 'completed' }, again);
    await s.at(20000, {}, again);
    assert.deepEqual(s.sent, ['plug/set OFF']);
    assert.equal(again.decorate(s.state).power.scheduled, false);
  } finally { s.done(); }
});

test('after the print: dropped when another print starts, kept on after an error', async () => {
  for (const next of [{ job: { file: 'b.gcode' } }, { job: { file: 'a.gcode' } }]) {
    const s = setup();
    try {
      s.actions.schedule('p', 'u');
      await s.at(0, { status: 'error', temps: cool });
      await s.at(9000, {});
      assert.deepEqual(s.sent, []);
      await s.at(10000, { status: 'completed', temps: { nozzle: { cur: 90 } } });
      await s.at(12000, {});
      await s.at(13000, { status: 'printing', ...next });
      await s.at(14000, { status: 'completed', temps: cool });
      await s.at(20000, {});
      assert.deepEqual(s.sent, [], next.job.file);
      assert.equal(s.actions.decorate(s.state).power.scheduled, false);
    } finally { s.done(); }
  }
});

test('after the print: checks the permission again, and gives up with a reason', async () => {
  for (const [over, reason] of [[{ allowed: false }, /no longer has permission/], [{ broken: true }, /did not answer/]]) {
    const s = setup(over);
    try {
      s.actions.schedule('p', 'u');
      Object.assign(s.state, { status: 'completed', temps: cool });
      for (let now = 0; now <= 6000; now += 1000) await s.at(now, {});
      assert.deepEqual(s.sent, []);
      const { power } = s.actions.decorate(s.state);
      assert.equal(power.scheduled, false);
      assert.match(power.error, reason);
    } finally { s.done(); }
  }
});

test('settings: bad targets are refused and removing the plug drops its schedule', () => {
  const s = setup();
  try {
    const power = (via, target) => () => s.actions.configure({ power: { p: { via, target } }, automations: [] });
    for (const bad of ['ftp://ha/x', 'nonsense', 'http://ha/', 'http://u:p@ha/x']) assert.throws(power('webhook', bad), /webhook should look like/);
    for (const bad of ['a/#', '+/b', '$SYS/x']) assert.throws(power('mqtt', bad), /without wildcards/);
    assert.throws(power('webhook', ''), /Enter the webhook address/);
    assert.throws(() => s.actions.configure({ power: { other: { via: 'mqtt', target: 'x' } }, automations: [] }), /Printer not found/);
    s.actions.schedule('p', 'u');
    s.actions.configure({ power: {}, automations: [] });
    assert.deepEqual(s.actions.data.scheduled, {});
    assert.equal(s.actions.decorate(s.state), s.state);
  } finally { s.done(); }
});

test('webhooks: each permission is enforced, and the address stays in the hub', async () => {
  const home = await fakeHome();
  const hub = await startHub({ printers: ['sim', 'other', { id: 'busy', name: 'Busy', type: 'mock', startPrinting: true, speed: 0.01 }] });
  try {
    const target = { via: 'webhook', target: home.url };
    const put = (cookie, body) => hub.call(URL_, { method: 'PUT', cookie, body });
    const config = { power: { sim: target, busy: target }, automations: [{ name: 'Fan', printer: 'sim', ...target }] };
    const user = async (name, claims, printers = 'all') => {
      const body = { username: `user-${name}`, password: 'a-long-password', role: 'member', permissions: { claims: Object.fromEntries(['printers:view', ...claims].map((c) => [c, 'all'])), printers } };
      assert.equal((await hub.call('/api/users', { cookie: hub.admin, body })).status, 200);
      return (await hub.call('/api/auth/login', { body: { username: `user-${name}`, password: 'a-long-password' } })).cookie;
    };
    const [viewer, on, off, active, runner, other, limited] = [
      await user('viewer', []), await user('on', ['printers:power-on']), await user('off', ['printers:power-off']),
      await user('active', ['printers:power-off', 'printers:power-off-active']), await user('runner', ['printers:automations']),
      await user('other', ['printers:power-on', 'printers:power-off', 'printers:automations'], ['other']),
      await user('limited', ['homeassistant:manage'], ['sim']),
    ];
    for (const cookie of [viewer, limited]) assert.equal((await put(cookie, config)).status, 403);
    assert.equal((await hub.call(URL_, { cookie: limited })).status, 403);
    const saved = await put(hub.admin, config);
    assert.equal(saved.status, 200, JSON.stringify(saved.data));
    const shown = JSON.stringify([saved.data, (await hub.call(URL_, { cookie: hub.admin })).data, (await hub.call('/api/printers', { cookie: hub.admin })).data]);
    assert.equal(shown.includes('secret-id'), false);
    assert.equal(fs.statSync(path.join(hub.dir, 'data', 'home-actions.json')).mode & 0o077, 0);
    // Saving again without the address keeps it.
    assert.equal((await put(hub.admin, saved.data)).status, 200);

    const fan = saved.data.automations[0].id;
    const press = async (cookie, printer, body, what = 'power') => (await hub.call(`/api/printers/${printer}/${what}`, { cookie, body })).status;
    const refused = [
      [viewer, 'sim', { action: 'on' }], [off, 'sim', { action: 'on' }], [on, 'sim', { action: 'off' }], [on, 'sim', { action: 'after-print' }],
      [off, 'busy', { action: 'off', confirm: true }],
    ];
    for (const [cookie, printer, body] of refused) assert.equal(await press(cookie, printer, body), 403, JSON.stringify(body));
    assert.equal(await press(off, 'sim', { id: fan }, 'automation'), 403);
    assert.equal(await press(other, 'sim', { action: 'on' }), 404);
    assert.equal(await press(other, 'other', { id: fan }, 'automation'), 404, "another printer's button");
    assert.equal(await press(active, 'busy', { action: 'off' }), 409);
    assert.equal(await press(off, 'sim', { action: 'explode' }), 400);
    assert.equal(home.calls.length, 0);

    assert.equal(await press(on, 'sim', { action: 'on' }), 200);
    assert.equal(await press(off, 'sim', { action: 'off' }), 200);
    assert.equal(await press(active, 'busy', { action: 'off', confirm: true }), 200);
    assert.equal(await press(runner, 'sim', { id: fan }, 'automation'), 200);
    assert.deepEqual(home.calls.map((c) => [c.method, c.body.action, c.body.printer]), [
      ['POST', 'power_on', 'sim'], ['POST', 'power_off', 'sim'], ['POST', 'power_off', 'busy'], ['POST', 'automation', 'sim'],
    ]);
    const power = async () => (await hub.call('/api/printers', { cookie: off })).data.find((p) => p.id === 'busy').power;
    assert.equal(await press(off, 'busy', { action: 'after-print' }), 200);
    assert.deepEqual(await power(), { on: true, active: true, scheduled: true, error: null });
    assert.equal(await press(off, 'busy', { action: 'keep-on' }), 200);
    assert.equal((await power()).scheduled, false);

    for (const status of [500, 302]) {
      home.status = status;
      assert.equal(await press(on, 'sim', { action: 'on' }), 502);
    }
    assert.equal(home.calls.some((c) => c.url === '/elsewhere'), false);
  } finally {
    await hub.stop();
    await home.close();
  }
});

test('MQTT: sent through the broker without being retained, and refused while disconnected', async () => {
  const broker = await fakeBroker();
  const hub = await startHub();
  try {
    const body = { power: { sim: { via: 'mqtt', target: 'plug/set' } }, automations: [{ name: 'Fan', printer: 'sim', via: 'mqtt', target: 'fan/run' }] };
    const saved = await hub.call(URL_, { method: 'PUT', cookie: hub.admin, body });
    const press = (what, data) => hub.call(`/api/printers/sim/${what}`, { cookie: hub.admin, body: data });
    assert.match((await press('power', { action: 'on' })).data.error, /not connected/);
    await hub.call('/api/home-assistant', { method: 'PUT', cookie: hub.admin, body: { enabled: true, url: broker.url } });
    await until(() => broker.get('printer-hub/status') === 'online');
    for (const [what, data] of [['power', { action: 'on' }], ['power', { action: 'off' }], ['automation', { id: saved.data.automations[0].id }]])
      assert.equal((await press(what, data)).status, 200);
    assert.deepEqual(broker.published.filter((m) => /^(plug|fan)/.test(m.topic)), [
      { topic: 'plug/set', payload: 'ON', retain: false }, { topic: 'plug/set', payload: 'OFF', retain: false }, { topic: 'fan/run', payload: 'PRESS', retain: false },
    ]);
  } finally {
    await hub.stop();
    await broker.close();
  }
});

test('the plug reports its state by webhook, which survives a restart and wins over a guess', async () => {
  let hub = await startHub();
  try {
    const { admin } = hub;
    const put = (state) => hub.call(URL_, { method: 'PUT', cookie: admin, body: { power: { sim: { via: 'mqtt', target: 'plug/set', state } }, automations: [] } });
    const power = async () => (await hub.call('/api/printers', { cookie: admin })).data[0].power;
    assert.equal((await put(null)).data.power.sim.state, null);
    assert.equal((await power()).on, true, 'it answers');
    const { token } = (await put({ via: 'webhook', token: 'chosen-by-someone' })).data.power.sim.state;
    assert.match(token, /^[0-9a-f]{48}$/);
    assert.equal(JSON.stringify((await hub.call('/api/printers', { cookie: admin })).data).includes(token), false);
    const hook = `/api/hooks/power/${token}`;
    const post = async (address, body) => (await hub.call(address, { body })).status;
    assert.equal(await post('/api/hooks/power/wrong', { state: 'off' }), 404);
    assert.equal(await post('/api/hooks/other/x', { state: 'off' }), 401);
    assert.equal((await hub.call(hook)).status, 405);
    assert.equal(await post(hook, { state: 'unavailable' }), 400);
    assert.equal((await power()).on, true);
    assert.equal(await post(hook, { state: 'off' }), 200);
    assert.equal((await power()).on, false);
    const { dir } = hub;
    await hub.stop({ keep: true });
    hub = await startHub({ dir });
    assert.equal((await power()).on, false);
    assert.equal((await put({ via: 'webhook' })).data.power.sim.state.token, token, 'saving keeps the address');
    assert.equal(await post(hook, { state: 'on' }), 200);
    assert.equal((await power()).on, true);
    await put(null);
    assert.equal(await post(hook, { state: 'off' }), 404);
  } finally { await hub.stop(); }
});

test('the plug reports its state by MQTT, also when set up while connected', async () => {
  const broker = await fakeBroker();
  const hub = await startHub();
  try {
    await hub.call('/api/home-assistant', { method: 'PUT', cookie: hub.admin, body: { enabled: true, url: broker.url } });
    await until(() => broker.get('printer-hub/status') === 'online');
    broker.inject('plug/state', 'OFF', { retain: true });
    const body = { power: { sim: { via: 'mqtt', target: 'plug/set', state: { via: 'mqtt', topic: 'plug/state' } } }, automations: [] };
    assert.equal((await hub.call(URL_, { method: 'PUT', cookie: hub.admin, body })).status, 200);
    const reads = async (on) => {
      for (let i = 0; i < 50; i++) {
        if ((await hub.call('/api/printers', { cookie: hub.admin })).data[0].power.on === on) return;
        await new Promise((r) => setTimeout(r, 40));
      }
      assert.fail(`never read ${on}`);
    };
    await reads(false);
    broker.inject('plug/state', '{"state":"ON"}');
    await reads(true);
    broker.inject('plug/state', 'unavailable');
    broker.inject('plug/state', 'off');
    await reads(false);
  } finally {
    await hub.stop();
    await broker.close();
  }
});

test('a plug that is off ends its schedule, and an unreachable printer on it is not printing', () => {
  const s = setup();
  try {
    s.actions.schedule('p', 'u');
    s.over.open = 'a.gcode';
    s.actions.report('p', 'off');
    assert.deepEqual(s.actions.data.scheduled, {});
    assert.equal(s.actions.active(s.state), true, 'it still answers, so it is printing');
    Object.assign(s.state, { online: false, status: 'offline' });
    assert.equal(s.actions.active(s.state), false);
  } finally { s.done(); }
});

test('the power button switches a printer off and on through a fake Home Assistant, by webhook and MQTT', async () => {
  const ha = await fakeHomeAssistant({ plugs: ['sim'] });
  const hub = await startHub({ printers: [{ id: 'sim', name: 'Sim', type: 'mock', plugUrl: `${ha.url}/plugs/sim` }], env: { HA_MQTT_URL: ha.broker.url } });
  try {
    const sim = async () => (await hub.call('/api/printers', { cookie: hub.admin })).data.find((p) => p.id === 'sim');
    const settles = async (online) => {
      for (let i = 0; i < 100; i++) {
        const p = await sim();
        if (p.online === online && p.power?.on === online) return;
        await new Promise((r) => setTimeout(r, 50));
      }
      assert.fail(`the printer didn't turn ${online ? 'on' : 'off'}: ${JSON.stringify((await sim()).power)}`);
    };
    await until(() => ha.broker.sessions.size > 0);
    for (const target of [{ via: 'webhook', target: `${ha.url}/api/webhook/sim-power` }, { via: 'mqtt', target: 'plugs/sim/set' }]) {
      const power = { sim: { ...target, state: { via: 'mqtt', topic: 'plugs/sim/state' } } };
      assert.equal((await hub.call(URL_, { method: 'PUT', cookie: hub.admin, body: { power, automations: [] } })).status, 200);
      await settles(true);
      for (const action of ['off', 'on']) {
        const res = await hub.call('/api/printers/sim/power', { cookie: hub.admin, body: { action } });
        assert.equal(res.status, 200, JSON.stringify(res.data));
        await settles(action === 'on');
      }
    }
    assert.deepEqual(ha.calls.map((c) => c.action), ['power_off', 'power_on']);
  } finally {
    await hub.stop();
    await ha.close();
  }
});

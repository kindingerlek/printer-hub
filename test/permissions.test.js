// RF-06: granular permissions, checked against a running hub with simulated printers.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AuthStore, allowed } = require('../lib/auth');
const { startHub } = require('./start-hub');
const { CLAIMS, PRESETS, can, covers, grant, revoke, normalize, routeClaims } = require('../lib/permissions');

const PASSWORD = 'some-password-1';
async function addUser(hub, username, claims, printers = 'all') {
  const { status, data } = await hub.call('/api/users', {
    cookie: hub.admin,
    body: { username, password: PASSWORD, role: 'member', permissions: { claims, printers } },
  });
  assert.equal(status, 200, data.error);
  const { cookie } = await hub.call('/api/auth/login', { body: { username, password: PASSWORD } });
  return { id: data.id, cookie };
}
const patch = (hub, id, body, cookie = hub.admin) => hub.call(`/api/users/${id}`, { method: 'PATCH', body, cookie });

// Reads a live stream into a list of [event, data].
async function listen(hub, cookie) {
  const stop = new AbortController();
  const res = await fetch(`${hub.base}/api/events`, { headers: { Cookie: cookie }, signal: stop.signal });
  const seen = [];
  const ended = (async () => {
    let text = '';
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      text += decoder.decode(chunk, { stream: true });
      for (let i; (i = text.indexOf('\n\n')) >= 0; text = text.slice(i + 2)) {
        const m = /^event: (.*)\ndata: (.*)$/s.exec(text.slice(0, i));
        if (m) seen.push([m[1], JSON.parse(m[2])]);
      }
    }
  })().catch(() => {});
  return { seen, ended, close: () => stop.abort() };
}
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

test('claims are validated along with what they depend on', () => {
  const ok = (claims) => normalize({ claims, printers: 'all' });
  for (const role of Object.values(PRESETS)) assert.deepEqual(normalize(role), role);
  assert.throws(() => ok({ 'made:up': 'all' }), /Invalid permissions/);
  assert.throws(() => ok({ constructor: 'all' }), /Invalid permissions/);
  assert.throws(() => ok({ 'printers:view': 'own' }), /Invalid permissions/);
  assert.throws(() => ok({ 'print:review': 'all', 'requests:view': 'own' }), /depends on/);
  assert.throws(() => ok({ 'library:view': 'own', 'library:manage': 'all' }), /depends on/);
  assert.throws(() => normalize({ claims: {}, printers: 'some' }), /Invalid permissions/);
  assert.throws(() => normalize(null), /Invalid permissions/);
  // The editor adds and removes dependencies the same way.
  for (const { id } of CLAIMS) ok(grant({}, id, 'all'));
  assert.deepEqual(grant({ 'requests:view': 'own' }, 'print:review'), {
    'requests:view': 'all',
    'print:review': 'all',
  });
  assert.deepEqual(revoke(PRESETS.member.claims, 'requests:view')['print:submit'], undefined);
  assert.deepEqual(grant(PRESETS.admin.claims, 'costs:view', 'own')['costs:payments'], undefined);
});

test('routes without a rule are refused, and account managers cannot reach stronger accounts', () => {
  const admin = { role: 'admin' };
  assert.equal(routeClaims('GET', ['something-new']), null);
  assert.equal(allowed(admin, 'GET', '/api/something-new'), false);
  assert.equal(allowed(admin, 'POST', '/api/printers/x/constructor'), false);
  assert.equal(allowed({ role: 'unknown' }, 'GET', '/api/printers'), false);
  assert.equal(covers({ role: 'operator' }, { role: 'member' }), true);
  assert.equal(covers({ role: 'operator' }, admin), false);
  assert.equal(covers({ permissions: { ...PRESETS.admin, printers: ['a'] } }, { role: 'member' }), false);
});

test('a failed save leaves access as it was', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-perm-'));
  try {
    const auth = new AuthStore(dir);
    const { id } = await auth.createUser({ username: 'someone', password: PASSWORD, role: 'admin' });
    await auth.createUser({ username: 'other', password: PASSWORD, role: 'admin' });
    auth.audit = () => {
      throw new Error('disk full');
    };
    await assert.rejects(auth.updateUser(id, { role: 'viewer' }), /disk full/);
    assert.equal(auth.getUser(id).role, 'admin');
    assert.throws(() => auth.deleteUser(id), /disk full/);
    assert.ok(auth.getUser(id));
    await assert.rejects(auth.createUser({ username: 'third', password: PASSWORD }), /disk full/);
    assert.equal(auth.listUsers().length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('user A sees only assigned printers, everywhere', async () => {
  const hub = await startHub({ printers: ['one', 'two'] });
  try {
    const a = await addUser(hub, 'user-a', { 'printers:view': 'all' }, ['one']);
    const get = (url) => hub.call(url, a);
    assert.deepEqual(
      (await get('/api/printers')).data.map((p) => p.id),
      ['one']
    );
    for (const what of ['camera', 'snapshot', 'thumb', 'files', 'print-options'])
      assert.ok([403, 404].includes((await get(`/api/printers/two/${what}`)).status), what);
    assert.equal(JSON.stringify((await get('/api/printers/two/camera')).data).includes('two'), false);
    for (const url of [
      'library',
      'library/folders',
      'jobs',
      'jobs.csv',
      'timelapses',
      'spools',
      'print-requests',
      'print-requests/queue',
      'balance',
      'statement',
      'statement-page',
      'debts',
      'expense-history',
      'printer-assets',
      'spool-accounts',
      'asset-transfers',
      'members',
      'users',
      'permissions',
      'printer-setup',
      'storage',
      'home-assistant',
      'slicer',
      'spoolman',
    ])
      assert.equal((await get(`/api/${url}`)).status, 403, url);
    for (const action of ['pause', 'resume', 'cancel', 'clear', 'light', 'control', 'slots', 'print', 'upload', 'power', 'automation'])
      assert.equal(
        (await hub.call(`/api/printers/one/${action}`, { ...a, body: { action: 'home', axes: 'xyz' } })).status,
        403,
        action
      );

    const live = await listen(hub, a.cookie);
    await hub.call('/api/jobs', { cookie: hub.admin, body: { file: 'secret.gcode', printerId: 'one' } });
    await hub.call('/api/printers/two/light', { cookie: hub.admin, body: { on: true } });
    await wait(700);
    live.close();
    assert.equal(live.seen[0][0], 'snapshot');
    assert.deepEqual(
      [...new Set(live.seen.map(([event]) => event))].filter((e) => !['snapshot', 'printer', 'printers'].includes(e)),
      []
    );
    assert.equal(JSON.stringify(live.seen).includes('"id":"two"'), false);
  } finally {
    await hub.stop();
  }
});

test('history, rolls and library entries follow the printer list', async () => {
  const hub = await startHub({ printers: ['one', 'two'] });
  try {
    const admin = { cookie: hub.admin };
    const user = await addUser(hub, 'scoped', grant(grant(PRESETS.viewer.claims, 'history:manage'), 'spools:manage'), [
      'one',
    ]);
    for (const printerId of ['one', 'two']) {
      await hub.call('/api/jobs', { ...admin, body: { file: `${printerId}.gcode`, printerId } });
      assert.equal(
        (
          await hub.call('/api/spools', {
            ...admin,
            body: { printerId, slot: 0, material: 'PLA', capacityGrams: 1000 },
          })
        ).status,
        200
      );
    }
    await fetch(`${hub.base}/api/library?name=x.gcode`, {
      method: 'POST',
      headers: { Cookie: hub.admin },
      body: 'G1 X1',
    });
    const [item] = (await hub.call('/api/library', admin)).data;
    assert.deepEqual((await hub.call('/api/library', user)).data, []);
    const shared = { everyone: 'use' };
    assert.equal(
      (await hub.call(`/api/library/${item.id}/shares`, { ...admin, method: 'PUT', body: shared })).status,
      200
    );
    const jobs = (await hub.call('/api/jobs', admin)).data,
      rolls = (await hub.call('/api/spools', admin)).data;
    assert.deepEqual(
      (await hub.call('/api/jobs', user)).data.filter((j) => j.manual).map((j) => j.printerId),
      ['one']
    );
    assert.deepEqual(
      (await hub.call('/api/spools', user)).data.map((r) => r.printerId),
      ['one']
    );
    const csv = await (await fetch(`${hub.base}/api/jobs.csv`, { headers: { Cookie: user.cookie } })).text();
    assert.match(csv, /one\.gcode/);
    assert.doesNotMatch(csv, /two\.gcode/);
    const other = jobs.find((j) => j.file === 'two.gcode'),
      roll = rolls.find((r) => r.printerId === 'two');
    assert.equal((await hub.call(`/api/jobs/${other.id}`, { ...user, method: 'DELETE' })).status, 404);
    assert.equal((await hub.call(`/api/spools/${roll.id}`, { ...user, method: 'DELETE' })).status, 404);
    assert.equal((await hub.call('/api/jobs', { ...user, body: { file: 'y.gcode', printerId: 'two' } })).status, 400);
    assert.deepEqual(Object.keys((await hub.call('/api/library', user)).data[0].fits), ['one']);
  } finally {
    await hub.stop();
  }
});

test('user B reaches only their own requests, files and costs', async () => {
  const hub = await startHub();
  try {
    const claims = {
      'printers:view': 'all',
      'requests:view': 'own',
      'print:submit': 'all',
      'queue:view': 'own',
      'library:view': 'own',
      'library:upload': 'all',
      'library:manage': 'own',
      'history:view': 'own',
      'costs:view': 'own',
    };
    const b = await addUser(hub, 'user-b', claims),
      c = await addUser(hub, 'user-c', claims);
    const upload = async (user, name, text, folder = '') => {
      const res = await fetch(`${hub.base}/api/library?name=${name}${folder && `&folder=${folder}`}`, {
        method: 'POST',
        headers: { Cookie: user.cookie },
        body: text,
      });
      return { status: res.status, data: await res.json() };
    };
    const mine = (await upload(b, 'mine.gcode', 'G1 X1')).data;
    const theirs = (await upload(c, 'theirs.gcode', 'G1 X2', 'Secret')).data;
    assert.deepEqual(
      (await hub.call('/api/library', b)).data.map((i) => i.name),
      ['mine.gcode']
    );
    assert.deepEqual((await hub.call('/api/library/folders', b)).data, []);
    assert.deepEqual((await hub.call('/api/library/folders', c)).data, ['Secret']);
    // The same answer as for a file that isn't there.
    const missing = await hub.call('/api/library/nothing/download', b);
    for (const what of ['download', 'thumb', 'project']) {
      const res = await hub.call(`/api/library/${theirs.id}/${what}`, b);
      assert.deepEqual([res.status, res.data], [missing.status, missing.data], what);
    }
    assert.equal((await hub.call(`/api/library/${theirs.id}`, { ...b, method: 'DELETE' })).status, 400);
    assert.equal(
      (await hub.call('/api/library/folders', { ...b, method: 'DELETE', body: { folder: 'Secret' } })).status,
      400
    );
    // An identical upload must not hand over someone else's entry.
    const copy = (await upload(b, 'theirs.gcode', 'G1 X2')).data;
    assert.notEqual(copy.id, theirs.id);
    assert.equal(
      (await hub.call(`/api/library/${mine.id}`, { ...b, method: 'PATCH', body: { name: 'renamed.gcode' } })).status,
      200
    );

    const request = (
      await hub.call('/api/print-requests', {
        ...c,
        body: { title: 'Private', fileName: 'p.gcode', fileBase64: Buffer.from('G1 X1').toString('base64') },
      })
    ).data;
    const timeline = await hub.call(`/api/print-requests/${request.id}/timeline`, { cookie: c.cookie });
    assert.equal(timeline.status, 200);
    assert.equal(timeline.data[0].kind, 'submitted');
    for (const what of ['', '/file', '/history', '/timeline', '/thumbnail?version=1'])
      assert.equal((await hub.call(`/api/print-requests/${request.id}${what}`, b)).status, 404, what);
    assert.equal((await hub.call('/api/balance', b)).status, 200);
    assert.equal((await hub.call('/api/statement-page?scope=general', b)).status, 403);
    assert.equal((await hub.call(`/api/statement-page?partner=${c.id}`, b)).status, 403);
    for (const url of [
      'financial-entries',
      'expenses',
      'debt-parties',
      'asset-transfers',
      'spool-accounts',
      'printer-assets',
    ])
      assert.equal((await hub.call(`/api/${url}`, { ...b, body: { action: 'pay' } })).status, 403, url);
    // Nothing links these prints to B, so they stay out of B's own history.
    await hub.call('/api/jobs', { cookie: hub.admin, body: { file: 'external.gcode', printerId: 'sim' } });
    assert.deepEqual((await hub.call('/api/jobs', b)).data, []);

    const live = await listen(hub, b.cookie);
    await upload(c, 'later.gcode', 'G1 X3');
    await wait(300);
    live.close();
    assert.equal(JSON.stringify(live.seen).includes('later.gcode'), false);
    assert.equal(JSON.stringify(live.seen).includes('external.gcode'), false);
  } finally {
    await hub.stop();
  }
});

test('each physical action needs its own claim', async () => {
  const hub = await startHub();
  try {
    const mover = await addUser(hub, 'mover', { 'printers:view': 'all', 'printers:move': 'all' });
    const control = (body) => hub.call('/api/printers/sim/control', { ...mover, body });
    assert.notEqual((await control({ action: 'home', axes: 'xyz' })).status, 403);
    assert.equal((await control({ action: 'temp', heater: 'nozzle', target: 200 })).status, 403);
    assert.equal((await control({ action: 'speed', value: 100 })).status, 403);
    assert.equal((await control({ action: 'constructor' })).status, 403);
    assert.equal((await control({})).status, 403);
    assert.equal((await hub.call('/api/printers/sim/light', { ...mover, body: { on: true } })).status, 403);
    assert.equal((await hub.call('/api/printers/sim/cancel', { ...mover, body: {} })).status, 403);
  } finally {
    await hub.stop();
  }
});

test('revoking access counts for the next request and ends open streams', async () => {
  const hub = await startHub({ printers: ['one', 'two'] });
  try {
    const user = await addUser(hub, 'watcher', { 'printers:view': 'all', 'library:view': 'all' });
    const bystander = await listen(hub, hub.admin);
    const live = await listen(hub, user.cookie);
    const camera = await fetch(`${hub.base}/api/printers/two/camera`, { headers: { Cookie: user.cookie } });
    const watching = (async () => {
      for await (const _ of camera.body);
    })().catch(() => {});
    await wait(200);
    assert.ok(live.seen.some(([event]) => event === 'library'));
    assert.equal(
      (await patch(hub, user.id, { permissions: { claims: { 'printers:view': 'all' }, printers: ['one'] } })).status,
      200
    );
    await Promise.race([
      Promise.all([live.ended, watching]),
      wait(3000).then(() => assert.fail('streams stayed open')),
    ]);
    assert.equal((await hub.call('/api/library', user)).status, 403);
    assert.equal((await hub.call('/api/printers/two/snapshot', user)).status, 404);
    assert.deepEqual(
      (await hub.call('/api/printers', user)).data.map((p) => p.id),
      ['one']
    );
    // Other people's streams aren't interrupted.
    const before = bystander.seen.length;
    await wait(600);
    assert.ok(bystander.seen.length > before);
    bystander.close();
  } finally {
    await hub.stop();
  }
});

test('managing accounts and granting permissions are separate, without a way up', async () => {
  const hub = await startHub();
  try {
    const manager = await addUser(hub, 'manager', { 'users:manage': 'all', 'printers:view': 'all' });
    const adminId = (await hub.call('/api/users', { cookie: hub.admin })).data.find((u) => u.username === 'admin').id;
    const all = { claims: PRESETS.admin.claims, printers: 'all' };
    assert.equal((await patch(hub, manager.id, { permissions: all }, manager.cookie)).status, 403);
    assert.equal((await patch(hub, manager.id, { role: 'admin' }, manager.cookie)).status, 403);
    assert.equal((await patch(hub, adminId, { password: 'taken-over-1' }, manager.cookie)).status, 403);
    assert.equal((await hub.call(`/api/users/${adminId}`, { ...manager, method: 'DELETE' })).status, 403);
    assert.equal((await hub.call('/api/permissions', manager)).status, 403);
    const add = (body) => hub.call('/api/users', { ...manager, body: { password: PASSWORD, ...body } });
    assert.equal((await add({ username: 'sneaky', role: 'admin' })).status, 403);
    assert.equal((await add({ username: 'sneaky', permissions: all })).status, 403);
    const plain = (await add({ username: 'newcomer' })).data;
    assert.deepEqual(plain.permissions, { claims: {}, printers: [] });
    assert.equal((await patch(hub, plain.id, { password: 'another-pass-1' }, manager.cookie)).status, 200);

    const granter = await addUser(hub, 'granter', { 'permissions:manage': 'all' });
    assert.equal((await patch(hub, plain.id, { role: 'viewer' }, granter.cookie)).status, 200);
    assert.equal((await patch(hub, plain.id, { password: 'another-pass-2' }, granter.cookie)).status, 403);
    assert.equal((await hub.call(`/api/users/${plain.id}`, { ...granter, method: 'DELETE' })).status, 403);
  } finally {
    await hub.stop();
  }
});

test('the last permission manager stays, and changes are audited and survive a restart', async () => {
  let hub = await startHub({ printers: ['one', 'two'] });
  try {
    const { dir } = hub,
      cookie = hub.admin;
    const adminId = (await hub.call('/api/users', { cookie })).data[0].id;
    for (const body of [{ role: 'operator' }, { permissions: { claims: {}, printers: 'all' } }]) {
      const res = await patch(hub, adminId, body);
      assert.equal(res.status, 400);
      assert.match(res.data.error, /At least one account/);
    }
    const user = await addUser(hub, 'someone', { 'printers:view': 'all' }, ['two']);
    assert.equal(
      (
        await patch(hub, user.id, {
          permissions: { claims: { 'printers:view': 'all', 'storage:view': 'all' }, printers: ['two'] },
        })
      ).status,
      200
    );
    await patch(hub, user.id, { password: 'changed-pass-1' });
    const { audit, printers } = (await hub.call(`/api/permissions?user=${user.id}`, { cookie })).data;
    assert.deepEqual(
      printers.map((p) => p.id),
      ['one', 'two']
    );
    assert.deepEqual(
      audit.map((e) => [e.action, e.actorName, e.targetName]),
      [
        ['permissions', 'admin', 'someone'],
        ['create', 'admin', 'someone'],
      ]
    );
    assert.equal(audit[0].before.claims['storage:view'], undefined);
    assert.equal(audit[0].after.claims['storage:view'], 'all');
    assert.doesNotMatch(JSON.stringify(audit), /pass|hash|salt/);

    await hub.stop({ keep: true });
    hub = await startHub({ dir, printers: ['one', 'two'] });
    const saved = (await hub.call('/api/users', { cookie })).data.find((u) => u.id === user.id);
    assert.deepEqual(saved.permissions, {
      claims: { 'printers:view': 'all', 'storage:view': 'all' },
      printers: ['two'],
    });
    assert.equal((await hub.call(`/api/permissions?user=${user.id}`, { cookie })).data.audit.length, 2);

    // A later printer that gets the same id must not be visible by accident.
    assert.equal((await hub.call('/api/printer-setup/two', { cookie, method: 'DELETE' })).status, 200);
    assert.deepEqual(
      (await hub.call('/api/users', { cookie })).data.find((u) => u.id === user.id).permissions.printers,
      []
    );
    // Going back to the profile drops the custom set.
    const reset = (await patch(hub, user.id, { role: 'member', permissions: null }, cookie)).data;
    assert.equal(reset.customized, false);
    assert.equal(can(reset, 'costs:view'), true);
  } finally {
    await hub.stop();
  }
});

test('accounts can be renamed and their devices signed out, within the same limits', async () => {
  const hub = await startHub();
  try {
    const cookie = hub.admin;
    const user = await addUser(hub, 'before', { 'printers:view': 'all' });
    const other = await addUser(hub, 'other', { 'users:manage': 'all', 'printers:view': 'all' });
    const adminId = (await hub.call('/api/users', { cookie })).data.find((u) => u.username === 'admin').id;
    assert.match((await patch(hub, user.id, { username: 'Other' })).data.error, /taken/);
    assert.equal((await patch(hub, user.id, { username: 'x' })).status, 400);
    assert.equal((await patch(hub, user.id, { locale: 'xx' })).status, 400);
    const renamed = await patch(hub, user.id, { username: ' After ', locale: 'pt-BR' });
    assert.deepEqual([renamed.data.username, renamed.data.locale], ['after', 'pt-BR']);
    // Still signed in; the old name no longer works, the new one does.
    assert.equal((await hub.call('/api/auth/me', user)).data.user.username, 'after');
    assert.equal((await hub.call('/api/auth/login', { body: { username: 'before', password: PASSWORD } })).status, 401);
    assert.equal((await hub.call('/api/auth/login', { body: { username: 'after', password: PASSWORD } })).status, 200);
    const { audit } = (await hub.call(`/api/permissions?user=${user.id}`, { cookie })).data;
    assert.deepEqual(
      [audit[0].action, audit[0].before.username, audit[0].after.username],
      ['rename', 'before', 'after']
    );

    const devices = `/api/users/${user.id}/sessions`;
    const list = (await hub.call(devices, other)).data;
    assert.equal(list.length, 2);
    assert.doesNotMatch(JSON.stringify(list), /token/i);
    // Neither the devices nor the name of a stronger account.
    assert.equal((await hub.call(`/api/users/${adminId}/sessions`, other)).status, 403);
    assert.equal((await hub.call(`/api/users/${adminId}/sessions`, { ...other, method: 'DELETE' })).status, 403);
    assert.equal((await patch(hub, adminId, { username: 'mine' }, other.cookie)).status, 403);
    assert.equal((await hub.call(devices, user)).status, 403);
    const granter = await addUser(hub, 'granter', { 'permissions:manage': 'all' });
    assert.equal((await hub.call(devices, granter)).status, 403);
    assert.equal((await patch(hub, user.id, { username: 'nope' }, granter.cookie)).status, 403);
    // A session is only reachable through the account it belongs to.
    const adminSession = (await hub.call('/api/auth/sessions', { cookie })).data[0].id;
    assert.equal((await hub.call(`${devices}/${adminSession}`, { ...other, method: 'DELETE' })).status, 400);
    assert.equal((await hub.call(devices, { cookie, method: 'DELETE' })).status, 200);
    assert.equal((await hub.call('/api/printers', user)).status, 401);
    assert.equal((await hub.call('/api/printers', { cookie })).status, 200);
  } finally {
    await hub.stop();
  }
});

test('editing the Spoolman stock takes both the inventory and the ownership permission', async () => {
  const hub = await startHub();
  try {
    const password = 'some-password-1';
    const statuses = async (username, claims) => {
      const made = await hub.call('/api/users', {
        cookie: hub.admin,
        body: { username, password, role: 'member', permissions: { claims, printers: 'all' } },
      });
      assert.ok(made.data.id, JSON.stringify(made.data));
      const { cookie } = await hub.call('/api/auth/login', { body: { username, password } });
      const list = [];
      for (const url of ['vendors', 'filaments/1', 'spools/1']) {
        const change = url === 'vendors' ? {} : { method: 'PATCH', body: { name: 5 } };
        list.push((await hub.call(`/api/spoolman/${url}`, { cookie, ...change })).status);
      }
      return list;
    };
    assert.deepEqual(await statuses('stock', { 'inventory:manage': 'all' }), [403, 403, 403]);
    assert.deepEqual(await statuses('assets', { 'costs:view': 'all', 'costs:assets': 'all' }), [403, 403, 403]);
    const both = await statuses('both', { 'inventory:manage': 'all', 'costs:view': 'all', 'costs:assets': 'all' });
    assert.ok(!both.includes(403), String(both));
  } finally {
    await hub.stop();
  }
});

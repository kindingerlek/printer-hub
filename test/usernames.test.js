const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { AuthStore } = require('../lib/auth');

test('account names, username rules, conflicts and legacy names', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-users-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const auth = new AuthStore(dir);
  const user = await auth.createUser({ name: 'Ana Maria Silva', username: 'Ana.Silva', password: 'password123' });
  assert.equal(user.username, 'ana.silva');
  assert.equal(user.name, 'Ana Maria Silva');
  await assert.rejects(auth.createUser({ name: 'Ana', username: 'ana.silva', password: 'password123' }), /taken/);
  await assert.rejects(auth.createUser({ name: 'Ana', username: 'ana123', password: 'password123' }), /Username/);
  assert.equal((await auth.createUser({ name: 'Ana', username: 'ana-ff', password: 'password123' })).username, 'ana-ff');
  const updated = await auth.updateUser(user.id, { name: 'Ana Silva', username: 'ana.msilva' });
  assert.equal(updated.id, user.id);
  assert.equal(auth.getUser(user.id).username, 'ana.msilva');
  auth.getUser(user.id).username = 'legacy123';
  assert.equal((await auth.updateUser(user.id, { name: 'Ana', username: 'legacy123' })).username, 'legacy123');
  await assert.rejects(auth.updateUser(user.id, { username: 'new123' }), /Username/);
});

test('a member can edit their own profile but cannot change access', async () => {
  const { startHub } = require('./start-hub');
  const hub = await startHub();
  try {
    const created = await hub.call('/api/users', { cookie: hub.admin, body: { name: 'Ana Silva', username: 'ana.silva', password: 'password123', role: 'member' } });
    assert.equal(created.status, 200);
    const login = await hub.call('/api/auth/login', { body: { username: 'ana.silva', password: 'password123' } });
    const changed = await hub.call('/api/auth/profile', { cookie: login.cookie, method: 'PATCH', body: { name: 'Ana Maria Silva', username: 'ana.msilva', role: 'admin' } });
    assert.equal(changed.status, 200);
    assert.equal(changed.data.user.name, 'Ana Maria Silva');
    assert.equal(changed.data.user.username, 'ana.msilva');
    assert.equal(changed.data.user.role, 'member');
    assert.equal(changed.data.user.id, created.data.id);
    assert.equal((await hub.call('/api/auth/profile', { method: 'PATCH', body: { username: 'outsider' } })).status, 401);
  } finally { hub.stop(); }
});

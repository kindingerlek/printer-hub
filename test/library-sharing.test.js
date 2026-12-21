// Personal libraries: owners, sharing, versions, cleanup and requests made from them.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { Library, RETENTION_MS } = require('../lib/library');
const { PRESETS } = require('../lib/permissions');
const { startHub } = require('./start-hub');

const DAY = 86400 * 1000;
const body = (text) => Readable.from([Buffer.from(text)]);
async function local(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'library-versions-'));
  try {
    await run(new Library(dir), dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('versions keep every file, refuse stale or mismatched uploads, and restore adds to the history', () =>
  local(async (lib, dir) => {
    const { id } = await lib.addFromStream('part.stl', body('one'), { ownerId: 'a' });
    await lib.addVersion(id, 'part v2.obj', body('two'), { by: 'b', message: ' Thicker ', base: 1 });
    const item = lib.get(id);
    assert.deepEqual([item.version, item.name, item.message, item.versionBy], [2, 'part v2.obj', 'Thicker', 'b']);
    assert.equal(lib.read(id).toString(), 'two');
    assert.equal(fs.readFileSync(lib.filePath(lib.at(item, 1)), 'utf8'), 'one');
    await assert.rejects(lib.addVersion(id, 'x.stl', body('x'), { by: 'a', base: 1 }), { status: 409 });
    await assert.rejects(lib.addVersion(id, 'x.stl', body('x'), { by: 'a' }), { status: 409 });
    await assert.rejects(lib.addVersion(id, 'x.gcode', body('G1 X1'), { by: 'a', base: 2 }), /must also be a model/);
    await assert.rejects(lib.addVersion(id, 'x.stl', body('two'), { by: 'a', base: 2 }), /same file/);
    // Two uploads at once: one wins, the other is told.
    const both = await Promise.allSettled(
      ['p', 'q'].map((t) => lib.addVersion(id, `${t}.stl`, body(t), { by: 'a', base: 2 }))
    );
    assert.deepEqual(both.map((r) => r.status).sort(), ['fulfilled', 'rejected']);
    await lib.restore(id, 1, { by: 'a', base: 3 });
    assert.deepEqual([lib.get(id).version, lib.get(id).restoredFrom, lib.read(id).toString()], [4, 1, 'one']);
    assert.deepEqual(
      lib.versions(lib.get(id)).map((v) => v.version),
      [4, 3, 2, 1]
    );
    assert.deepEqual(
      fs.readdirSync(path.join(lib.dir, id)).filter((n) => n.startsWith('incoming')),
      []
    );
    assert.equal(new Library(dir).read(id).toString(), 'one');
    lib.remove(id);
    assert.equal(fs.existsSync(path.join(lib.dir, id)), false);
  }));

test('files of replaced versions go after 30 days with what was sliced from them, but the history stays', () =>
  local(async (lib) => {
    const { id } = await lib.addFromStream('part.stl', body('one'), { ownerId: 'a' });
    const print = await lib.addFromStream('part.gcode', body('; one'), { ownerId: 'b', modelId: id, modelVersion: 1 });
    // An old model still gives 30 days from the moment it's replaced.
    lib.get(id).addedAt = Date.now() - 400 * DAY;
    assert.equal(lib.purge(), 0);
    await lib.addVersion(id, 'part.stl', body('two'), { by: 'a', base: 1 });
    const at = lib.get(id).versions[0].supersededAt;
    assert.equal(lib.printExpiresAt(print), at + RETENTION_MS);
    assert.equal(lib.purge(undefined, at + RETENTION_MS - 1), 0);

    lib.pin(id, 1, true);
    assert.equal(lib.purge(undefined, at + 90 * DAY), 0);
    lib.pin(id, 1, false);
    assert.ok(lib.expiresAt(lib.get(id).versions[0]) >= at + RETENTION_MS, 'unpinning starts the 30 days again');

    const later = Date.now() + 31 * DAY;
    assert.equal(
      lib.purge((item, version) => item === id && version === 1, later),
      0,
      'used by an open request'
    );
    const heldPrint = (item) => item === print.id;
    assert.equal(lib.purge(heldPrint, later), 1);
    assert.ok(fs.existsSync(lib.filePath(print)));
    assert.equal(lib.purge(undefined, later), 1);
    assert.equal(fs.existsSync(lib.filePath(print)), false);
    assert.equal(lib.purge(undefined, later), 0);

    const old = lib.versions(lib.get(id))[1];
    assert.deepEqual([old.version, old.name, old.removedAt, old.sha256.length], [1, 'part.stl', later, 64]);
    assert.equal(lib.read(id).toString(), 'two');
    assert.throws(() => lib.read(print.id), { status: 410 });
    assert.throws(() => lib.restore(id, 1, { by: 'a', base: 2 }), { status: 410 });
    // Uploading the same G-code again must store it, not find the removed one.
    const again = await lib.addFromStream('part.gcode', body('; one'), { ownerId: 'b' });
    assert.notEqual(again.id, print.id);
    lib.remove(id);
    assert.equal(
      lib.items.some((i) => i.id === print.id),
      false
    );
  }));

test('files from before owners existed are adopted once and stay open to everyone', () =>
  local(async (lib, dir) => {
    const old = await lib.addFromStream('old.stl', body('old'), { folder: 'Gifts' });
    const orphan = await lib.addFromStream('orphan.stl', body('orphan'), { ownerId: 'gone' });
    const own = await lib.addFromStream('own.stl', body('own'), { ownerId: 'b', folder: 'Mine' });
    fs.writeFileSync(lib.foldersFile, JSON.stringify(['Empty']));
    const next = new Library(dir);
    next.adopt('admin', (id) => ['admin', 'b'].includes(id));
    assert.deepEqual([next.get(old.id).ownerId, next.access(next.get(old.id), 'b')], ['admin', 'use']);
    assert.deepEqual([next.get(orphan.id).ownerId, next.access(next.get(orphan.id), 'b')], ['admin', null]);
    assert.equal(next.get(own.id).ownerId, 'b');
    assert.deepEqual(next.folders('admin'), ['Empty', 'Gifts']);
    assert.deepEqual(next.folders('b'), ['Mine']);
    next.setShares(old.id, {});
    next.adopt('admin', () => true);
    assert.equal(next.access(next.get(old.id), 'b'), null, 'taking the share back is not undone');
  }));

const PASSWORD = 'some-password-1';
const CLAIMS = {
  'printers:view': 'all',
  'library:view': 'own',
  'library:upload': 'all',
  'library:manage': 'own',
  'library:share': 'all',
  'requests:view': 'own',
  'print:submit': 'all',
};
async function hubWith(names, claims = CLAIMS) {
  const hub = await startHub();
  const users = {};
  for (const username of names) {
    const { data } = await hub.call('/api/users', {
      cookie: hub.admin,
      body: { username, password: PASSWORD, role: 'member', permissions: { claims, printers: 'all' } },
    });
    const { cookie } = await hub.call('/api/auth/login', { body: { username, password: PASSWORD } });
    users[username] = { id: data.id, cookie };
  }
  const send = async (user, url, text) => {
    const res = await fetch(hub.base + url, { method: 'POST', headers: { Cookie: user.cookie }, body: text });
    return { status: res.status, data: await res.json() };
  };
  const share = (user, id, shares) => hub.call(`/api/library/${id}/shares`, { ...user, method: 'PUT', body: shares });
  return { hub, users, send, share, admin: { cookie: hub.admin } };
}

test('sharing opens a file at the chosen level, and taking it back closes it at once', async () => {
  const { hub, users, send, share, admin } = await hubWith(['ana', 'bia', 'caio']);
  try {
    const { ana, bia, caio } = users;
    const item = (await send(ana, '/api/library?name=part.stl&folder=Private', 'one')).data;
    const url = `/api/library/${item.id}`;
    assert.equal((await send(ana, `${url}/versions?name=part.stl&base=1&message=Fix`, 'two')).status, 200);
    const status = async (user, path = '', options = {}) =>
      (await hub.call(url + path, { ...user, ...options })).status;
    assert.equal(await status(bia, '/thumb'), 400);
    assert.equal((await share(bia, item.id, { everyone: 'edit' })).status, 400);

    assert.equal((await share(ana, item.id, { users: { [bia.id]: 'use' } })).status, 200);
    const seen = (await hub.call('/api/library', bia)).data[0];
    assert.deepEqual([seen.access, seen.ownerName, seen.version], ['use', 'ana', 2]);
    assert.deepEqual(seen.can, { edit: false, share: false, versions: false, addVersion: false });
    for (const key of ['folder', 'shares', 'versions', 'message']) assert.equal(key in seen, false, key);
    assert.deepEqual((await hub.call('/api/library/folders', bia)).data, []);
    assert.equal(await (await fetch(`${hub.base}${url}/download`, { headers: { Cookie: bia.cookie } })).text(), 'two');
    for (const what of ['/versions', '/versions/1/download', '/versions/1/thumb'])
      assert.equal(await status(bia, what), 403, what);
    assert.equal((await send(bia, `${url}/versions?name=x.stl&base=2`, 'x')).status, 403);
    assert.equal(await status(bia, '', { method: 'PATCH', body: { name: 'mine.stl' } }), 403);
    assert.equal(await status(bia, '', { method: 'DELETE' }), 403);
    assert.equal(await status(caio, '/download'), 400);

    assert.equal((await share(ana, item.id, { everyone: 'use', users: { [bia.id]: 'edit' } })).status, 200);
    assert.equal(await status(caio, '/versions'), 403);
    const history = (await hub.call(`${url}/versions`, bia)).data;
    assert.deepEqual(
      history.map((v) => [v.version, v.by, v.message]),
      [
        [2, 'ana', 'Fix'],
        [1, 'ana', ''],
      ]
    );
    const third = await send(bia, `${url}/versions?name=x.3mf&base=2`, 'three');
    assert.deepEqual([third.status, third.data.version, third.data.access], [200, 3, 'edit']);
    assert.equal((await send(ana, `${url}/versions?name=y.stl&base=2`, 'late')).status, 409);
    assert.equal(await status(bia, '/versions/1/restore', { body: { base: 3 } }), 200);
    // Pinning, sharing and deleting stay with the owner.
    assert.equal(await status(bia, '/versions/1/pin', { method: 'PUT', body: { pinned: true } }), 403);
    assert.equal((await share(bia, item.id, {})).status, 403);
    assert.equal(await status(ana, '/versions/1/pin', { method: 'PUT', body: { pinned: true } }), 200);
    assert.equal((await hub.call(`${url}/versions`, ana)).data.at(-1).pinned, true);

    for (const bad of [
      { everyone: 'all' },
      { users: { [bia.id]: 'owner' } },
      { users: { nobody: 'use' } },
      { users: [], everyone: 'x' },
    ])
      assert.equal((await share(ana, item.id, bad)).status, 400, JSON.stringify(bad));
    assert.equal((await share(ana, item.id, {})).status, 200);
    for (const user of [bia, caio]) {
      assert.deepEqual((await hub.call('/api/library', user)).data, []);
      assert.equal(await status(user, '/download'), 400);
    }
    // Someone who sees everything still can't file it in the owner's folders.
    assert.equal((await hub.call('/api/library', admin)).data[0].access, 'all');
    assert.equal(await status(admin, '', { method: 'PATCH', body: { folder: 'X' } }), 400);
    assert.equal(await status(admin, '', { method: 'PATCH', body: { tags: ['ok'] } }), 200);
    const people = (await hub.call('/api/library/people', ana)).data;
    assert.deepEqual(Object.keys(people[0]).sort(), ['id', 'library', 'username']);
  } finally {
    await hub.stop();
  }
});

test('a request from the library keeps the version it was made from', async () => {
  const { hub, users, send, share } = await hubWith(['ana', 'bia']);
  try {
    const { ana, bia } = users;
    const item = (await send(ana, '/api/library?name=part.stl', 'one')).data;
    const ask = (user, more) =>
      hub.call('/api/print-requests', { ...user, body: { title: 'T', libraryId: item.id, ...more } });
    assert.equal((await ask(bia)).status, 404);
    const made = (await ask(ana)).data;
    assert.deepEqual([made.fileName, made.libraryVersion], ['part.stl', 1]);
    await send(ana, `/api/library/${item.id}/versions?name=part.stl&base=1`, 'two');
    const file = await fetch(`${hub.base}/api/print-requests/${made.id}/file`, { headers: { Cookie: ana.cookie } });
    assert.equal(await file.text(), 'one');
    await share(ana, item.id, { users: { [bia.id]: 'use' } });
    assert.equal((await ask(bia, { libraryVersion: 1 })).status, 404);
    assert.equal((await ask(bia, { libraryVersion: 2 })).status, 201);
    const next = await hub.call(`/api/print-requests/${made.id}/file`, {
      ...ana,
      method: 'PUT',
      body: { version: 1, message: 'Newer', libraryId: item.id },
    });
    assert.deepEqual([next.data.version, next.data.libraryVersion, next.data.status], [2, 2, 'pending']);
    const history = (await hub.call(`/api/print-requests/${made.id}/history`, ana)).data;
    assert.deepEqual(
      history.map((v) => v.libraryVersion),
      [2, 1]
    );
  } finally {
    await hub.stop();
  }
});

test('the hub removes expired files at startup, except what an open request uses', async () => {
  const { hub: first, users, send } = await hubWith(['ana']);
  let hub = first;
  try {
    const { ana } = users;
    const ids = [];
    for (const name of ['kept', 'gone']) {
      const item = (await send(ana, `/api/library?name=${name}.stl`, `${name} one`)).data;
      if (name === 'kept') await hub.call('/api/print-requests', { ...ana, body: { title: 'T', libraryId: item.id } });
      await send(ana, `/api/library/${item.id}/versions?name=${name}.stl&base=1`, `${name} two`);
      ids.push(item.id);
    }
    await hub.stop({ keep: true });
    const index = path.join(hub.dir, 'data', 'library', 'index.json');
    const items = JSON.parse(fs.readFileSync(index, 'utf8'));
    for (const item of items) for (const v of item.versions || []) v.supersededAt -= 31 * DAY;
    fs.writeFileSync(index, JSON.stringify(items));
    hub = await startHub({ dir: hub.dir });
    const old = async (id) => (await hub.call(`/api/library/${id}/versions`, ana)).data[1];
    assert.equal((await old(ids[0])).removedAt, null);
    assert.ok((await old(ids[1])).removedAt);
    assert.equal((await hub.call(`/api/library/${ids[1]}/versions/1/download`, ana)).status, 410);
  } finally {
    await hub.stop();
  }
});

test('deleting a user asks what happens to their library', async () => {
  const { hub, users, send, share, admin } = await hubWith(['ana', 'bia', 'caio']);
  try {
    const { ana, bia, caio } = users;
    const a = (await send(ana, '/api/library?name=a.stl&folder=F', 'a')).data;
    const b = (await send(bia, '/api/library?name=b.stl', 'b')).data;
    await share(bia, b.id, { users: { [ana.id]: 'edit' } });
    const remove = (id, body) => hub.call(`/api/users/${id}`, { ...admin, method: 'DELETE', body });
    assert.equal((await hub.call(`/api/users/${ana.id}/library`, admin)).data.count, 1);
    assert.equal((await remove(ana.id, {})).status, 409);
    assert.equal((await remove(ana.id, { library: 'transfer', to: 'nobody' })).status, 400);
    assert.equal((await remove(ana.id, { library: 'transfer', to: ana.id })).status, 400);
    assert.equal((await hub.call('/api/auth/me', ana)).data.user.username, 'ana', 'nothing happened yet');
    assert.equal((await remove(ana.id, { library: 'transfer', to: bia.id })).status, 200);
    const mine = (await hub.call('/api/library', bia)).data;
    assert.deepEqual(mine.map((i) => i.name).sort(), ['a.stl', 'b.stl']);
    assert.ok(mine.every((i) => i.access === 'owner' && !i.shares));
    assert.deepEqual((await hub.call('/api/library/folders', bia)).data, ['F']);
    assert.equal((await remove(bia.id, { library: 'delete' })).status, 200);
    assert.equal(fs.existsSync(path.join(hub.dir, 'data', 'library', a.id)), false);
    assert.equal((await remove(caio.id, {})).status, 200, 'no library, no question');
  } finally {
    await hub.stop();
  }
});

test('only admins start with access to other people’s files, and members with no library', () => {
  assert.equal(PRESETS.admin.claims['library:view'], 'all');
  for (const role of ['operator', 'viewer']) assert.equal(PRESETS[role].claims['library:view'], 'own', role);
  assert.equal(PRESETS.operator.claims['library:share'], 'all');
  assert.deepEqual(
    Object.keys(PRESETS.member.claims).filter((id) => id.startsWith('library')),
    []
  );
});

test('moving a model takes along what was sliced from it and kept beside it', () =>
  local(async (lib) => {
    const { id } = await lib.addFromStream('part.stl', body('one'), { ownerId: 'a', folder: 'A' });
    const add = (name, extra) => lib.addFromStream(name, body(name), { ownerId: 'a', modelId: id, folder: 'A', ...extra });
    const beside = await add('beside.gcode');
    const elsewhere = await add('elsewhere.gcode', { folder: 'B' });
    const others = await add('others.gcode', { ownerId: 'b' });
    const loose = await add('loose.gcode', { modelId: undefined });
    lib.update(id, { folder: 'C' });
    assert.deepEqual([id, beside.id, elsewhere.id, others.id, loose.id].map((i) => lib.get(i).folder), ['C', 'C', 'B', 'A', 'A']);
    lib.update(id, { folder: '' });
    assert.deepEqual([lib.get(id).folder, lib.get(beside.id).folder], [undefined, undefined]);
    lib.update(beside.id, { folder: 'D' });
    assert.equal(lib.get(id).folder, undefined);
  }));

// Sharing a library folder: access follows the folder, for every way to reach a file.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable } = require('node:stream');
const { Library } = require('../lib/library');
const { startHub } = require('./start-hub');

const body = (text) => Readable.from([Buffer.from(text)]);
async function local(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folder-sharing-'));
  try {
    const lib = new Library(dir);
    const add = (name, folder, ownerId = 'ana') => lib.addFromStream(name, body(`${ownerId} ${name}`), { ownerId, ...(folder ? { folder } : {}) });
    await run(lib, add, dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
const use = { users: { bia: 'use' } };

test('a shared folder opens what is inside it, at the highest level that applies', () =>
  local(async (lib, add, dir) => {
    const top = await add('top.stl', 'Work');
    const deep = await add('deep.stl', 'Work/Acme/Parts');
    const near = await add('near.stl', 'Workshop');
    const loose = await add('loose.stl');
    lib.setFolderShares('ana', 'Work', use);
    const access = (item, user = 'bia') => lib.access(lib.get(item.id), user);
    assert.deepEqual([top, deep, near, loose].map((i) => access(i)), ['use', 'use', null, null]);
    assert.equal(lib.get(deep.id).shares, undefined, 'nothing is copied to the file');
    lib.setShares(deep.id, { users: { bia: 'edit' } });
    assert.equal(access(deep), 'edit');
    lib.setFolderShares('ana', 'Work/Acme', { everyone: 'edit' });
    assert.deepEqual([access(deep, 'caio'), access(top, 'caio')], ['edit', null]);
    lib.setFolderShares('ana', 'Work', {});
    lib.setFolderShares('ana', 'Work/Acme', {});
    assert.deepEqual([access(top), access(deep), access(deep, 'caio')], [null, 'edit', null], 'its own sharing stays');
    lib.setFolderShares('ana', 'Work', use);
    assert.equal(new Library(dir).access(new Library(dir).get(top.id), 'bia'), 'use');
    for (const bad of [{ everyone: 'all' }, { users: { bia: 'owner' } }, { users: [], everyone: 1 }])
      assert.throws(() => lib.setFolderShares('ana', 'Work', bad), /Invalid sharing/);
    assert.throws(() => lib.setFolderShares('ana', 'Nope', use), /Unknown folder/);
    assert.throws(() => lib.setFolderShares('ana', '', use), /Unknown folder/);
  }));

test('files moved in and out, and folders renamed, merged, emptied or removed', () =>
  local(async (lib, add) => {
    const a = await add('a.stl', 'Work/Sub');
    const b = await add('b.stl', 'Other');
    lib.setFolderShares('ana', 'Work', use);
    const access = (item) => lib.access(lib.get(item.id), 'bia');
    lib.update(b.id, { folder: 'Work/Sub' });
    assert.equal(access(b), 'use');
    lib.setShares(b.id, { users: { bia: 'edit' } });
    lib.update(b.id, { folder: 'Else' });
    assert.equal(access(b), 'edit', 'its own sharing moves with it');
    lib.setShares(b.id, {});
    assert.equal(access(b), null);

    lib.renameFolder('Work', 'Clients/Work', 'ana');
    assert.equal(access(a), 'use');
    // Joining a private folder must not open what was there.
    const c = await add('c.stl', 'Private');
    lib.renameFolder('Clients/Work', 'Private', 'ana');
    assert.deepEqual([access(a), access(c), lib.folderShares.ana], [null, null, undefined]);

    lib.setFolderShares('ana', 'Private', use);
    lib.update(a.id, { folder: '' });
    lib.update(c.id, { folder: '' });
    assert.ok(lib.folders('ana').includes('Private'), 'an empty shared folder stays in sight');
    lib.update(c.id, { folder: 'Private/In' });
    lib.setFolderShares('ana', 'Private/In', { users: { caio: 'use' } });
    lib.removeFolder('Private', 'ana');
    assert.deepEqual([lib.get(c.id).folder, access(c), lib.access(lib.get(c.id), 'caio')], ['In', null, 'use']);
    lib.removeFolder('In', 'ana');
    assert.equal(lib.access(lib.get(c.id), 'caio'), null);
    await add('d.stl', 'Private');
    assert.equal(lib.sharesOver('ana', 'Private').length, 0, 'a new folder of that name starts private');
  }));

test('a recipient sees the folder from where it is shared, not what it is inside of', () =>
  local(async (lib, add) => {
    const item = await add('a.stl', 'Secret client/Acme/Parts');
    lib.setFolderShares('ana', 'Secret client/Acme', use);
    lib.setFolderShares('ana', 'Secret client/Acme/Parts', { users: { bia: 'edit', caio: 'use' } });
    const { id, ...place } = lib.sharedPlace(lib.get(item.id), 'bia');
    assert.deepEqual(place, { name: 'Acme', path: 'Parts' });
    assert.deepEqual(lib.sharedFolders('bia'), [{ id, name: 'Acme', ownerId: 'ana', folders: ['Parts'] }]);
    assert.deepEqual(lib.sharedFolders('caio').map((f) => [f.name, f.folders]), [['Parts', []]]);
    assert.deepEqual(lib.sharedFolders('ana'), []);
    assert.equal(lib.sharedPlace(lib.get(item.id), 'ana'), null);
    assert.doesNotMatch(JSON.stringify([lib.sharedFolders('bia'), place]), /Secret/);
  }));

test('a deleted account leaves no access behind, and a transfer never mixes shared folders', () =>
  local(async (lib, add, dir) => {
    const anas = await add('a.stl', 'Work');
    const bias = await add('b.stl', 'Work', 'bia');
    const alone = await add('c.stl', 'Only', 'bia');
    lib.setFolderShares('ana', 'Work', { users: { bia: 'use', caio: 'use' } });
    lib.setFolderShares('bia', 'Work', { users: { ana: 'use', dora: 'edit' } });
    lib.leave('bia', 'ana');
    assert.deepEqual([bias, alone].map((i) => [lib.get(i.id).ownerId, lib.get(i.id).folder]), [['ana', 'Work (2)'], ['ana', 'Only']]);
    const who = (item) => ['bia', 'caio', 'dora'].filter((u) => lib.access(lib.get(item.id), u));
    assert.deepEqual([who(anas), who(bias), who(alone)], [['caio'], ['dora'], []]);
    assert.ok(lib.folderShares.ana.every((s) => !('ana' in s.users) && !('bia' in s.users)));
    lib.leave('caio');
    assert.deepEqual(lib.folderShares.ana.map((s) => s.folder), ['Work (2)']);
    // Owners gone from the accounts file: files and folders are adopted, still apart.
    const next = new Library(dir);
    next.adopt('dora', (id) => id === 'dora');
    assert.deepEqual([next.get(anas.id).ownerId, next.folders('dora')], ['dora', ['Only', 'Work', 'Work (2)']]);
    next.leave('dora');
    assert.deepEqual([next.items, next.folderShares], [[], {}]);
  }));

test('libraries from before folder sharing still load', () =>
  local(async (lib, add, dir) => {
    const item = await add('a.stl', 'Work');
    assert.equal(fs.existsSync(path.join(dir, 'library', 'folder-shares.json')), false);
    const next = new Library(dir);
    assert.deepEqual([next.access(next.get(item.id), 'bia'), next.sharedFolders('bia')], [null, []]);
  }));

const PASSWORD = 'some-password-1';
const CLAIMS = {
  'printers:view': 'all', 'library:view': 'own', 'library:upload': 'all', 'library:manage': 'own',
  'library:share': 'all', 'library:slice': 'all', 'requests:view': 'own', 'print:submit': 'all', 'print:start': 'all', 'printers:files': 'all',
};
async function people(hub, names) {
  const users = {};
  for (const [username, claims] of Object.entries(names)) {
    const { data } = await hub.call('/api/users', {
      cookie: hub.admin,
      body: { username, password: PASSWORD, role: 'member', permissions: { claims, printers: 'all' } },
    });
    const { cookie } = await hub.call('/api/auth/login', { body: { username, password: PASSWORD } });
    users[username] = { id: data.id, cookie };
  }
  return users;
}
// The live events one user gets.
async function listen(hub, user) {
  const abort = new AbortController();
  const res = await fetch(`${hub.base}/api/events`, { headers: { Cookie: user.cookie }, signal: abort.signal });
  const last = {};
  let text = '';
  (async () => {
    const decoder = new TextDecoder();
    for await (const chunk of res.body) {
      text += decoder.decode(chunk, { stream: true });
      const parts = text.split('\n\n');
      text = parts.pop();
      for (const part of parts) {
        const m = /^event: (.+)\ndata: (.*)$/s.exec(part);
        if (m) last[m[1]] = JSON.parse(m[2]);
      }
    }
  })().catch(() => {});
  return {
    last,
    until: async (test) => {
      for (let n = 0; n < 200; n += 1) {
        if (test(last)) return;
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      assert.fail(`event didn't come: ${JSON.stringify(last.library)}`);
    },
    stop: () => abort.abort(),
  };
}

test('a shared folder opens and closes every way to reach its files', async () => {
  const hub = await startHub();
  const streams = [];
  try {
    const { 'library:share': _, ...noShare } = CLAIMS;
    const { ana, bia, caio } = await people(hub, { ana: CLAIMS, bia: CLAIMS, caio: noShare });
    const admin = { cookie: hub.admin };
    const send = async (user, url, text) => {
      const res = await fetch(hub.base + url, { method: 'POST', headers: { Cookie: user.cookie }, body: text });
      return { status: res.status, data: await res.json() };
    };
    const share = (user, shares, more = {}) =>
      hub.call('/api/library/folders/shares', { ...user, method: 'PUT', body: { folder: 'Top/Work', ...shares, ...more } });
    const model = (await send(ana, '/api/library?name=part.stl&folder=Top/Work', 'one')).data;
    const print = (await send(ana, '/api/library?name=part.gcode&folder=Top/Work/Sub', '; one\nG1 X1\n')).data;
    const hidden = (await send(ana, '/api/library?name=hidden.stl&folder=Top', 'hidden')).data;
    await send(ana, `/api/library/${model.id}/versions?name=part.stl&base=1`, 'two');
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(20)]);
    assert.equal((await send(ana, `/api/library/${model.id}/thumb`, png)).status, 200);

    const [toAna, toBia, toCaio] = await Promise.all([ana, bia, caio].map((user) => listen(hub, user)));
    streams.push(toAna, toBia, toCaio);
    const url = `/api/library/${model.id}`;
    const get = async (user, p) => (await fetch(hub.base + p, { headers: { Cookie: user.cookie } })).status;
    const reach = async (user) => ({
      list: (await hub.call('/api/library', user)).data.map((i) => i.name).sort(),
      download: await get(user, `${url}/download`),
      thumb: await get(user, `${url}/thumb`),
      versions: await get(user, `${url}/versions`),
      old: await get(user, `${url}/versions/1/download`),
      request: (await hub.call('/api/print-requests', { ...user, body: { title: 'T', libraryId: model.id } })).status,
      send: (await hub.call(`/api/library/${print.id}/send`, { ...user, body: { printerId: 'sim' } })).status,
    });
    const closed = { list: [], download: 400, thumb: 400, versions: 400, old: 400, request: 404, send: 400 };
    assert.deepEqual(await reach(bia), closed);

    // Only the owner, or someone who manages all files, and only with permission.
    assert.equal((await share(bia, { everyone: 'use' })).status, 400, 'bia has no such folder of her own');
    assert.equal((await share(bia, { everyone: 'use' }, { ownerId: ana.id })).status, 403);
    assert.equal((await share(caio, { everyone: 'use' })).status, 403);
    assert.equal((await share(ana, { users: { nobody: 'use' } })).status, 400);
    assert.equal((await hub.call('/api/library/folders/other', { ...ana, body: { folder: 'X' } })).status, 404);

    assert.equal((await share(ana, { users: { [bia.id]: 'use' } })).status, 200);
    await toBia.until((last) => last.library.length === 2 && last['library-info'].shared.length);
    const open = { list: ['part.gcode', 'part.stl'], download: 200, thumb: 200, versions: 403, old: 403, request: 201, send: 200 };
    assert.deepEqual(await reach(bia), open);
    assert.deepEqual(await reach(caio), closed);
    assert.equal(await get(bia, `/api/library/${hidden.id}/download`), 400);
    const seen = (await hub.call('/api/library', bia)).data.find((i) => i.id === print.id);
    assert.deepEqual([seen.access, seen.sharedFolder.name, seen.sharedFolder.path], ['use', 'Work', 'Sub']);
    for (const key of ['folder', 'shares', 'viaFolder']) assert.equal(key in seen, false, key);
    const { space, ...info } = (await hub.call('/api/library/info', bia)).data;
    assert.deepEqual(space, { used: 0, quota: null });
    assert.deepEqual(info, { mine: [], names: {}, shared: [{ id: seen.sharedFolder.id, name: 'Work', ownerId: ana.id, ownerName: 'ana', folders: ['Sub'] }] });
    const bell = (await hub.call('/api/notifications', bia)).data.items.find((n) => n.type === 'library.shared');
    assert.equal(bell.params.name, 'Work');
    // Nothing the recipient gets names the folder above.
    assert.doesNotMatch(JSON.stringify([toBia.last, info, seen, bell]), /Top/);
    assert.deepEqual((await hub.call('/api/library/info', ana)).data.mine, [{ folder: 'Top/Work', users: { [bia.id]: 'use' } }]);

    // Collaborating adds versions, but the file still belongs to its owner.
    assert.equal((await send(bia, `${url}/versions?name=part.stl&base=2`, 'three')).status, 403);
    await share(ana, { users: { [bia.id]: 'edit' } });
    assert.equal((await send(bia, `${url}/versions?name=part.stl&base=2`, 'three')).status, 200);
    assert.deepEqual([await get(bia, `${url}/versions`), await get(bia, `${url}/versions/1/download`)], [200, 200]);
    for (const options of [{ method: 'DELETE' }, { method: 'PATCH', body: { folder: 'Mine' } }])
      assert.equal((await hub.call(url, { ...bia, ...options })).status, 403);
    assert.equal((await hub.call(`${url}/shares`, { ...bia, method: 'PUT', body: { everyone: 'use' } })).status, 403);

    // Moving files in and out.
    assert.equal((await hub.call(url, { ...ana, method: 'PATCH', body: { folder: 'Top' } })).status, 200);
    await toBia.until((last) => last.library.length === 1);
    assert.equal(await get(bia, `${url}/download`), 400);
    await hub.call(url, { ...ana, method: 'PATCH', body: { folder: 'Top/Work' } });
    assert.equal(await get(bia, `${url}/download`), 200);
    // Renaming keeps it open, and the notification too.
    await hub.call('/api/library/folders', { ...ana, method: 'PATCH', body: { from: 'Top/Work', to: 'Top/Job' } });
    assert.equal(await get(bia, `${url}/download`), 200);
    assert.ok((await hub.call('/api/notifications', bia)).data.items.some((n) => n.type === 'library.shared'));

    // Someone who manages all files may take it back.
    assert.equal((await share(admin, {}, { folder: 'Top/Job', ownerId: ana.id })).status, 200);
    await toBia.until((last) => !last.library.length && !last['library-info'].shared.length);
    assert.deepEqual(await reach(bia), closed);
    assert.equal((await hub.call('/api/notifications', bia)).data.items.some((n) => n.type === 'library.shared'), false);
    assert.deepEqual([toCaio.last.library, toCaio.last['library-info'].shared], [[], []]);
    assert.equal(toAna.last.library.length, 3);
  } finally {
    for (const stream of streams) stream.stop();
    await hub.stop();
  }
});

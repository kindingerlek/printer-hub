// A user's space limit: what counts, the exact limit, and every way a library grows.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { PassThrough, Readable } = require('node:stream');
const { Library, RETENTION_MS } = require('../lib/library');
const { AuthStore } = require('../lib/auth');
const { startHub } = require('./start-hub');

const MB = 1024 * 1024;
const text = (n, letter = 'a') => Readable.from([Buffer.alloc(n, letter)]);
const own = { ownerId: 'ana' };
const full = { status: 413 };
async function local(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'library-quota-'));
  try {
    const lib = new Library(dir);
    const limits = { ana: 100 };
    lib.quota = (id) => limits[id] ?? null;
    await run(lib, limits, dir);
    // Nothing half received stays, in the bookkeeping or on disk.
    assert.equal(lib.holds.size, 0);
    const folders = fs.readdirSync(lib.dir, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    assert.deepEqual(folders.sort(), lib.items.map((i) => i.id).sort());
    for (const id of folders) assert.deepEqual(fs.readdirSync(path.join(lib.dir, id)).filter((n) => n.startsWith('incoming')), []);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('a library fills up to the exact limit, whether or not the size is known beforehand', () =>
  local(async (lib) => {
    await assert.rejects(lib.addFromStream('a.stl', text(101), own), full);
    await assert.rejects(lib.addFromStream('a.stl', text(101), own, { expected: 101 }), full);
    // One that claims to be smaller than it is.
    await assert.rejects(lib.addFromStream('a.stl', text(101), own, { expected: 5 }), full);
    await lib.addFromStream('a.stl', text(60), own);
    await assert.rejects(lib.addFromStream('b.stl', text(41, 'b'), own, { expected: 41 }), full);
    await lib.addFromStream('b.stl', text(40, 'b'), own, { expected: 40 });
    assert.equal(lib.usage('ana'), 100);
    await assert.rejects(lib.addFromStream('c.stl', text(1, 'c'), own), full);
    // The same file again takes no space.
    assert.equal((await lib.addFromStream('b.stl', text(40, 'b'), own, { expected: 40 })).name, 'b.stl');
    await assert.rejects(lib.addFromStream('b.stl', text(40, 'x'), own, { expected: 40 }), full);
    await lib.addFromStream('c.stl', text(500, 'c'), { ownerId: 'bia' });
    assert.equal(lib.usage('bia'), 500);
  }));

test('uploads at the same time share the space, and a broken one gives its part back', () =>
  local(async (lib) => {
    const results = await Promise.allSettled(
      ['a', 'b', 'c', 'd', 'e'].map((l, n) => lib.addFromStream(`${l}.stl`, text(30, l), own, n % 2 ? { expected: 30 } : {}))
    );
    assert.equal(results.filter((r) => r.status === 'fulfilled').length, 3);
    assert.ok(results.every((r) => r.status === 'fulfilled' || r.reason.status === 413));
    assert.equal(lib.usage('ana'), 90);

    lib.remove(lib.items[0].id);
    const slow = new PassThrough();
    const waiting = lib.addFromStream('slow.stl', slow, own, { expected: 40 });
    await assert.rejects(lib.addFromStream('x.stl', text(1, 'x'), own, { expected: 1 }), full, 'set aside from the start');
    slow.destroy(new Error('gone'));
    await assert.rejects(waiting, /gone/);
    await lib.addFromStream('x.stl', text(40, 'x'), own);
    assert.equal(lib.usage('ana'), 100);
  }));

test('versions count for the owner until their files go', () =>
  local(async (lib, limits) => {
    const { id } = await lib.addFromStream('a.stl', text(40), own);
    const add = (n, letter, more) => lib.addVersion(id, 'a.stl', text(n, letter), { by: 'bia', base: lib.get(id).version, ...more });
    await assert.rejects(add(61, 'b'), { status: 413, message: /owner’s library/ });
    await add(30, 'b');
    assert.equal(lib.usage('ana'), 70);
    await assert.rejects(lib.restore(id, 1, { by: 'ana', base: 2 }), full);
    assert.equal(lib.get(id).version, 2);
    const both = await Promise.allSettled([add(30, 'c', { expected: 30 }), lib.addFromStream('p.stl', text(30, 'p'), own, { expected: 30 })]);
    assert.deepEqual(both.map((r) => r.status), ['fulfilled', 'rejected']);
    assert.deepEqual([lib.usage('ana'), lib.usage('bia')], [100, 0]);

    lib.pin(id, 1, true);
    lib.purge(undefined, Date.now() + RETENTION_MS + 1000);
    assert.equal(lib.usage('ana'), 70, 'version 2 is gone, the pinned one stays');
    // A limit below what's in use deletes nothing and only stops growth.
    limits.ana = 10;
    assert.equal(lib.items.length, 1);
    await assert.rejects(lib.addFromStream('q.stl', text(1, 'q'), own), full);
    lib.update(id, { name: 'renamed.stl', folder: 'F' });
    delete limits.ana;
    await lib.addFromStream('q.stl', text(200, 'q'), own);
    lib.remove(id);
    assert.equal(lib.usage('ana'), 200);
  }));

test('a limit lowered, or a file handed on, during an upload still counts at the end', () =>
  local(async (lib, limits) => {
    const slow = new PassThrough();
    const waiting = lib.addFromStream('slow.stl', slow, own, { expected: 50 });
    slow.write(Buffer.alloc(20));
    limits.ana = 49;
    slow.end(Buffer.alloc(30));
    await assert.rejects(waiting, full);

    const { id } = await lib.addFromStream('a.stl', text(10), { ownerId: 'bia' });
    const next = new PassThrough();
    const version = lib.addVersion(id, 'a.stl', next, { by: 'bia', base: 1, expected: 40 });
    lib.leave('bia', 'ana');
    next.end(Buffer.alloc(40));
    await assert.rejects(version, full);
    assert.equal(lib.usage('ana'), 10);
  }));

test('the limit is a whole number of MB, kept with the account', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-auth-'));
  try {
    const auth = new AuthStore(dir);
    const { id } = await auth.createUser({ username: 'ana', password: 'some-password-1', role: 'admin' });
    assert.equal(auth.publicUser(auth.getUser(id)).quotaMb, null);
    for (const quotaMb of [0, -1, 1.5, '5', NaN, 1e12]) await assert.rejects(auth.updateUser(id, { quotaMb }), /library limit/, String(quotaMb));
    assert.equal((await auth.updateUser(id, { quotaMb: 5 })).quotaMb, 5);
    assert.equal((await auth.updateUser(id, { locale: 'pt-BR' })).quotaMb, 5);
    assert.equal(new AuthStore(dir).getUser(id).quotaMb, 5);
    assert.equal((await auth.updateUser(id, { quotaMb: null })).quotaMb, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('the hub refuses what does not fit on every route, and shows the space', async () => {
  const outputs = fs.mkdtempSync(path.join(os.tmpdir(), 'quota-slicer-'));
  let sliced = 0;
  const slicer = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      let data = { ok: true, version: 'fake', vendors: {}, profiles: [] };
      if (req.url === '/slice') {
        const output = path.join(outputs, `${(sliced += 1)}.gcode`);
        fs.writeFileSync(output, Buffer.alloc(MB / 2, `${sliced}`));
        data = { id: String(sliced), output, stats: { material: 'PLA', layerHeight: 0.2 } };
      }
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    });
  });
  await new Promise((resolve) => slicer.listen(0, '127.0.0.1', resolve));
  const hub = await startHub({
    printers: [{ id: 'sim', name: 'Sim', type: 'mock', slicer: { vendor: 'V', machine: 'M' } }],
    env: { SLICER_URL: `http://127.0.0.1:${slicer.address().port}` },
  });
  try {
    const admin = { cookie: hub.admin };
    const password = 'some-password-1';
    const users = {};
    for (const username of ['ana', 'bia']) {
      const { data } = await hub.call('/api/users', { ...admin, body: { username, password, role: 'operator' } });
      users[username] = { id: data.id, cookie: (await hub.call('/api/auth/login', { body: { username, password } })).cookie };
    }
    const { ana, bia } = users;
    const limit = (user, quotaMb, as = admin) => hub.call(`/api/users/${user.id}`, { ...as, method: 'PATCH', body: { quotaMb } });
    const send = async (user, url, bytes, letter) => {
      const res = await fetch(hub.base + url, { method: 'POST', headers: { Cookie: user.cookie }, body: Buffer.alloc(bytes, letter) });
      return { status: res.status, data: await res.json() };
    };
    assert.equal((await limit(ana, 2, ana)).status, 403, 'only who manages users');
    assert.equal((await limit(ana, 0)).status, 400);
    assert.equal((await limit(ana, 2)).data.quotaMb, 2);

    const model = (await send(ana, '/api/library?name=a.stl', MB, 'a')).data;
    // Too large to be sent before the answer comes, so this also checks that it arrives.
    const refused = await send(ana, '/api/library?name=b.stl', 20 * MB, 'b');
    assert.deepEqual([refused.status, /space left in your library/.test(refused.data.error)], [413, true]);
    assert.equal((await send(ana, '/api/printers/sim/upload?name=b.gcode', MB + 1, 'b')).status, 413);

    await hub.call(`/api/library/${model.id}/shares`, { ...ana, method: 'PUT', body: { users: { [bia.id]: 'edit' } } });
    const byBia = await send(bia, `/api/library/${model.id}/versions?name=a.stl&base=1`, MB + 1, 'c');
    assert.deepEqual([byBia.status, /owner’s library/.test(byBia.data.error)], [413, true]);
    assert.equal((await send(bia, `/api/library/${model.id}/versions?name=a.stl&base=1`, MB / 2, 'c')).status, 200);
    assert.equal((await hub.call(`/api/library/${model.id}/versions/1/restore`, { ...ana, body: { base: 2 } })).status, 413);

    const slice = (user) => hub.call(`/api/library/${model.id}/slice`, { ...user, body: { printerId: 'sim', process: '0.20mm', filament: 'F' } });
    assert.equal((await slice(ana)).status, 200, 'exactly full');
    assert.equal((await slice(ana)).status, 413);
    assert.equal((await slice(bia)).status, 200, 'counts for who slices it');

    const space = { used: 2 * MB, quota: 2 * MB };
    assert.deepEqual((await hub.call('/api/library/info', ana)).data.space, space);
    const storage = (await hub.call('/api/storage', admin)).data;
    const row = storage.users.find((u) => u.id === ana.id);
    assert.deepEqual([row.used, row.quota], [space.used, space.quota]);
    const mine = (await hub.call(`/api/users/${ana.id}/library`, admin)).data;
    assert.deepEqual([mine.used, mine.quota], [space.used, space.quota]);
    // Others learn nothing about her space.
    const theirs = JSON.stringify([(await hub.call('/api/library/info', bia)).data, (await hub.call('/api/library/people', bia)).data]);
    assert.doesNotMatch(theirs, /quotaMb/);
    assert.deepEqual((await hub.call('/api/library/info', bia)).data.space, { used: MB / 2, quota: null });

    // Handing her library to someone it doesn't fit changes nothing.
    await limit(bia, 2);
    const hand = () => hub.call(`/api/users/${ana.id}`, { ...admin, method: 'DELETE', body: { library: 'transfer', to: bia.id } });
    const no = await hand();
    assert.deepEqual([no.status, /new owner/.test(no.data.error)], [413, true]);
    assert.equal((await hub.call('/api/library/info', ana)).data.space.used, 2 * MB);
    await limit(bia, 3);
    assert.equal((await hand()).status, 200);
    assert.equal((await hub.call('/api/library/info', bia)).data.space.used, 2.5 * MB);
    const dirs = fs.readdirSync(path.join(hub.dir, 'data', 'library'), { withFileTypes: true }).filter((e) => e.isDirectory());
    assert.equal(dirs.length, 3, 'refused files left nothing behind');
  } finally {
    await hub.stop();
    await new Promise((resolve) => slicer.close(resolve));
    fs.rmSync(outputs, { recursive: true, force: true });
  }
});

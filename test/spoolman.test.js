const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Spoolman } = require('../lib/spoolman');
const { SpoolStore } = require('../lib/spools');

test('Spoolman reads pages and rejects failed responses', async () => {
  const calls = [];
  const client = new Spoolman('http://spoolman:7912', async (url) => {
    calls.push(url);
    return { ok: true, json: async () => calls.length === 1 ? Array.from({ length: 100 }, (_, id) => ({ id })) : [{ id: 101 }] };
  });
  assert.equal((await client.list()).length, 101);
  assert.match(calls[1], /offset=100/);
  await assert.rejects(new Spoolman('http://spoolman', async () => ({ ok: false, status: 503 })).spool(1), /503/);
  await assert.rejects(client.spool('../1'), /Invalid/);
  assert.throws(() => new Spoolman('http://user:secret@host'), /Invalid/);
});

test('linked spool retains external balance on outage and never subtracts local jobs', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoolman-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const jobs = { jobs: [{ printerId: 'p', startedAt: Date.now() + 1, outcome: 'success', filament: [{ slot: 0, grams: 200 }] }], openJob: () => null };
  const store = new SpoolStore(dir, jobs);
  const external = { id: 42, remaining_weight: 650, initial_weight: 1000, filament: { material: 'PLA', color_hex: 'FF0000' } };
  const linked = store.bind('p', 0, external);
  assert.equal(linked.remainingGrams, 650);
  assert.deepEqual(linked.color, [255, 0, 0]);
  assert.throws(() => store.adjust(linked.id, 500), /Spoolman/);
  await store.refreshExternal({ spool: async () => { throw new Error('offline'); } });
  const restored = new SpoolStore(dir, jobs).list()[0];
  assert.equal(restored.remainingGrams, 650);
  assert.equal(restored.spoolmanId, 42);
  await store.refreshExternal({ spool: async () => ({ ...external, remaining_weight: 600 }) });
  assert.equal(store.list()[0].remainingGrams, 600);
});

test('creates a spool with explicit zero values and validates weights before sending', async () => {
  const calls = [];
  const client = new Spoolman('http://spoolman', async (url, options) => {
    calls.push({ url, options });
    return { ok: true, json: async () => ({ id: 7 }) };
  });
  const result = await client.createSpool({ filamentId: 2, initialWeight: '1000', remainingWeight: '0', price: '0', location: 'Shelf' });
  assert.equal(result.id, 7);
  assert.equal(calls[0].options.method, 'POST');
  assert.deepEqual(JSON.parse(calls[0].options.body), { filament_id: 2, initial_weight: 1000, remaining_weight: 0, price: 0, location: 'Shelf' });
  await assert.rejects(client.createSpool({ filamentId: 2, initialWeight: 1000, remainingWeight: 1001 }), /Invalid remaining/);
  await assert.rejects(client.createSpool({ filamentId: 2, initialWeight: 1000 }), /Invalid remaining/);
  assert.equal(calls.length, 1);
});

test('imports a SpoolmanDB filament once and reuses its external ID', async () => {
  let existing = [];
  const calls = [];
  const client = new Spoolman('http://spoolman', async (url, options) => {
    const path = new URL(url).pathname;
    const body = options.body && JSON.parse(options.body);
    calls.push({ path, body });
    let result;
    if (path.endsWith('/external/filament')) result = [{ id: 'demo_pla', manufacturer: 'Demo', name: 'Red', material: 'PLA', density: 1.24, diameter: 1.75, weight: 1000, color_hex: 'FF0000' }];
    else if (path.endsWith('/vendor')) result = [{ id: 8, name: 'Demo' }];
    else if (path.endsWith('/filament') && body) { result = { id: 9, ...body }; existing = [result]; }
    else result = existing;
    return { ok: true, json: async () => result };
  });
  assert.equal((await client.importFilament('demo_pla')).id, 9);
  assert.equal(calls.find((c) => c.body)?.body.external_id, 'demo_pla');
  assert.equal((await client.importFilament('demo_pla')).id, 9);
  assert.equal(calls.filter((c) => c.path.endsWith('/filament') && c.body).length, 1);
});

test('sends spool details including dates and purchaser comment', async () => {
  let body;
  const client = new Spoolman('http://spoolman', async (_url, options) => {
    body = JSON.parse(options.body);
    return { ok: true, json: async () => ({ id: 3 }) };
  });
  await client.createSpool({ filamentId: 1, initialWeight: 1000, remainingWeight: 800, spoolWeight: 127, lotNumber: 'A1', firstUsed: '2026-12-10', comment: 'Bought by: jo' });
  assert.equal(body.spool_weight, 127);
  assert.equal(body.lot_nr, 'A1');
  assert.equal(body.first_used, '2026-12-10T12:00:00.000Z');
  assert.equal(body.comment, 'Bought by: jo');
});

test('creates a custom filament and validates details before posting', async () => {
  let submitted;
  const client = new Spoolman('http://spoolman', async (_url, options) => {
    submitted = JSON.parse(options.body);
    return { ok: true, json: async () => ({ id: 12 }) };
  });
  assert.equal((await client.createCustomFilament({ name: 'Blue', material: 'PLA', density: 1.24, diameter: 1.75, weight: 1000, color: '#123abc' })).id, 12);
  assert.deepEqual(submitted, { name: 'Blue', material: 'PLA', density: 1.24, diameter: 1.75, weight: 1000, color_hex: '123abc' });
  await assert.rejects(client.createCustomFilament({ name: 'Blue', material: 'PLA', density: 0, diameter: 1.75, weight: 1000, color: '#123abc' }), /Invalid custom/);
});

test('bulk slot changes are applied together and reject stale selections', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoolman-assign-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SpoolStore(dir, { jobs: [], openJob: () => null });
  const a = store.bind('p', 0, { id: 1, remaining_weight: 800, filament: { material: 'PLA' } });
  const b = store.bind('p', 1, { id: 2, remaining_weight: 700, filament: { material: 'PETG' } });
  const changes = [
    { slot: 0, expectedRollId: a.id, spool: { id: 3, filament: { material: 'PLA' } } },
    { slot: 1, expectedRollId: 'stale', spool: { id: 4, filament: { material: 'PLA' } } },
  ];
  assert.throws(() => store.replaceBindings('p', changes), /changed/);
  assert.equal(store.current('p', 0).id, a.id);
  assert.equal(store.current('p', 1).id, b.id);
  changes[1].expectedRollId = b.id;
  store.replaceBindings('p', changes);
  assert.equal(store.current('p', 0).spoolmanId, 3);
  assert.equal(store.current('p', 1).spoolmanId, 4);
  assert.equal(new SpoolStore(dir, { jobs: [], openJob: () => null }).current('p', 0).spoolmanId, 3);
  assert.throws(() => store.replaceBindings('p', changes), /changed/);
});

test('a physical Spoolman roll cannot occupy two slots but distinct rolls and swaps are allowed', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoolman-distinct-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SpoolStore(dir, { jobs: [], openJob: () => null });
  const first = { id: 1, filament: { id: 9, material: 'PLA' } };
  const second = { id: 2, filament: { id: 9, material: 'PLA' } };
  const a = store.bind('p', 0, first);
  assert.throws(() => store.bind('p', 1, first), /more than one slot/);
  const b = store.bind('p', 1, second);
  assert.throws(() => store.replaceBindings('p', [{ slot: 1, expectedRollId: b.id, spool: first }]), /more than one slot/);
  assert.throws(() => store.replaceBindings('p', [{ slot: 0, expectedRollId: a.id, spool: first }, { slot: 1, expectedRollId: b.id, spool: first }]), /more than one slot/);
  store.replaceBindings('p', [{ slot: 0, expectedRollId: a.id, spool: second }, { slot: 1, expectedRollId: b.id, spool: first }]);
  assert.equal(store.current('p', 0).spoolmanId, 2);
  assert.equal(store.current('p', 1).spoolmanId, 1);
});

test('deleted and archived external rolls are identified without discarding the last balance', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoolman-missing-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SpoolStore(dir, { jobs: [], openJob: () => null });
  store.bind('p', 0, { id: 1, remaining_weight: 750, filament: { material: 'PLA' } });
  await store.refreshExternal({ spool: async () => { throw Object.assign(new Error('not found'), { status: 404 }); } });
  assert.equal(store.list()[0].spoolmanMissing, true);
  assert.equal(store.list()[0].remainingGrams, 750);
  await store.refreshExternal({ spool: async () => ({ id: 1, archived: true, remaining_weight: 700, filament: { material: 'PLA' } }) });
  assert.equal(store.list()[0].spoolmanMissing, false);
  assert.equal(store.list()[0].spoolmanArchived, true);
  assert.equal(store.list()[0].remainingGrams, 700);
});

test('in-flight refresh does not overwrite a roll replaced while fetching', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoolman-race-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SpoolStore(dir, { jobs: [], openJob: () => null });
  store.bind('p', 0, { id: 1, remaining_weight: 750, filament: { material: 'PLA' } });
  let release;
  const pending = store.refreshExternal({ spool: () => new Promise((resolve) => { release = resolve; }) });
  store.bind('p', 0, { id: 2, remaining_weight: 600, filament: { material: 'PETG' } });
  release({ id: 1, remaining_weight: 1, filament: { material: 'PLA' } });
  await pending;
  assert.equal(store.list()[0].spoolmanId, 2);
  assert.equal(store.list()[0].remainingGrams, 600);
});

test('overlapping refresh requests are serialized and the latest value is reread', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'spoolman-refresh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new SpoolStore(dir, { jobs: [], openJob: () => null });
  store.bind('p', 0, { id: 1, remaining_weight: 900, filament: { material: 'PLA' } });
  let release, calls = 0;
  const client = { spool: async () => {
    calls++;
    if (calls === 1) return new Promise((resolve) => { release = resolve; });
    return { id: 1, remaining_weight: 700, filament: { material: 'PLA' } };
  } };
  const first = store.refreshExternal(client);
  const second = store.refreshExternal(client);
  release({ id: 1, remaining_weight: 800, filament: { material: 'PLA' } });
  await Promise.all([first, second]);
  assert.equal(calls, 2);
  assert.equal(store.list()[0].remainingGrams, 700);
});

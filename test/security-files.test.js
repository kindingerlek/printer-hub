// Secrets on disk, the CSV export and crafted .3mf files.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { AuthStore } = require('../lib/auth');
const { ExpenseStore } = require('../lib/expenses');
const { JobLog } = require('../lib/jobs');
const { PrinterStore } = require('../lib/printers');
const { projectFilaments, zipPreview } = require('../lib/library');
const { startHub } = require('./start-hub');

const MB = 1024 * 1024;
const posix = { skip: process.platform === 'win32' && 'no Unix file modes on Windows' };
const modeOf = (file) => fs.statSync(file).mode & 0o777;
const loose = (file, text) => {
  fs.writeFileSync(file, text);
  fs.chmodSync(file, 0o644);
};
function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'secure-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('printers.json is private: new, saved by an older version, or after a crash', posix, (t) => {
  const types = { mock: { meta: { fields: [] } } };
  const fresh = path.join(tempDir(t), 'data');
  new PrinterStore(fresh, types);
  assert.equal(modeOf(path.join(fresh, 'printers.json')), 0o600);

  const dir = tempDir(t);
  const file = path.join(dir, 'printers.json');
  loose(file, '[]');
  loose(`${file}.tmp`, 'left by a crash');
  const store = new PrinterStore(dir, types);
  assert.equal(modeOf(file), 0o600, 'tightened at startup');
  assert.equal(modeOf(`${file}.tmp`), 0o600);
  fs.chmodSync(`${file}.tmp`, 0o644);
  store.add({ type: 'mock', name: 'Sim' });
  assert.equal(modeOf(file), 0o600, 'the old temporary file does not pass on its permissions');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))[0].name, 'Sim');
  assert.ok(!fs.existsSync(`${file}.tmp`));
});

test('auth.json is private too', posix, (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'auth.json');
  loose(file, '{"users":[],"sessions":[]}');
  const auth = new AuthStore(dir);
  assert.equal(modeOf(file), 0o600);
  loose(`${file}.tmp`, 'left by a crash');
  auth.save();
  assert.equal(modeOf(file), 0o600);
});

test('the database with the push keys is private and keeps its data', posix, (t) => {
  const dir = tempDir(t);
  const file = path.join(dir, 'kobra-x.sqlite');
  const first = new ExpenseStore(dir);
  assert.equal(modeOf(file), 0o600);
  first.db.prepare('INSERT INTO push_keys VALUES (1,?,?)').run('public', 'private');
  first.db.close();
  fs.chmodSync(file, 0o644);
  const again = new ExpenseStore(dir);
  assert.equal(modeOf(file), 0o600);
  assert.equal(again.db.prepare('SELECT private FROM push_keys').get().private, 'private');
  again.db.close();
});

test('a file that can not be made private does not stop the hub', posix, (t) => {
  const dir = tempDir(t);
  loose(path.join(dir, 'printers.json'), '[]');
  t.mock.method(fs, 'chmodSync', () => {
    throw Object.assign(new Error('not permitted'), { code: 'EPERM' });
  });
  const warn = t.mock.method(console, 'warn', () => {});
  assert.deepEqual(new PrinterStore(dir, {}).all(), []);
  assert.match(warn.mock.calls[0].arguments[0], /printers\.json/);
});

test('the CSV export keeps spreadsheets from running text as formulas', (t) => {
  const job = { startedAt: 0, endedAt: null, printerName: 'P', item: 'x', file: 'x.gcode', outcome: 'done', quantity: 1, printSeconds: 3600, grams: 12.5, notes: '' };
  const log = new JobLog(tempDir(t));
  const cells = (over) => log.csv([{ ...job, ...over }]).slice(log.csv([]).length + 2);
  for (const start of ['=', '+', '-', '@', '\t', '\r']) {
    const text = `${start}SUM(1)`;
    for (const key of ['printerName', 'item', 'file', 'notes']) assert.ok(cells({ [key]: text }).includes(`"'${text}"`), `${key} ${JSON.stringify(text)}`);
  }
  assert.ok(cells({ notes: '=A1&"x"' }).includes(`"'=A1&""x"""`), 'quotes are still escaped');
  assert.ok(cells({ notes: '-1+cmd' }).includes(`"'-1+cmd"`));
  assert.ok(cells({ notes: 'a=b' }).includes('"a=b"'), 'only the first character counts');
  assert.ok(cells({ grams: -2.5, printSeconds: -3600 }).includes('"-1.00","-2.5"'), 'numbers stay numbers');
  assert.ok(cells({}).includes('"1","1.00","12.5"'));
});

// A zip with one deflated entry of `real` bytes that says it has `stated`.
function bomb(entry, real, stated) {
  const packed = zlib.deflateRawSync(Buffer.alloc(real, 32));
  const name = Buffer.from(entry);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(packed.length, 18);
  local.writeUInt32LE(stated, 22);
  local.writeUInt16LE(name.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(8, 10);
  central.writeUInt32LE(packed.length, 20);
  central.writeUInt32LE(stated, 24);
  central.writeUInt16LE(name.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(46 + name.length, 12);
  end.writeUInt32LE(30 + name.length + packed.length, 16);
  return Buffer.concat([local, name, packed, central, name, end]);
}
const SETTINGS = 'Metadata/project_settings.config';
const PICTURE = 'Metadata/plate_1.png';

test('a .3mf entry over the unpack limit is refused, whatever size it states', (t) => {
  const file = path.join(tempDir(t), 'big.3mf');
  for (const stated of [40 * MB, 100]) {
    // Unpacking stops at the limit rather than being checked afterwards.
    assert.throws(() => zipPreview(bomb(PICTURE, 40 * MB, stated)), { code: 'ERR_BUFFER_TOO_LARGE' });
    fs.writeFileSync(file, bomb(SETTINGS, 40 * MB, stated));
    assert.deepEqual(projectFilaments(file), []);
  }
  assert.equal(zipPreview(bomb(PICTURE, MB, MB)), null, 'a small entry is unpacked, and is not a picture');
});

test('uploading such a .3mf leaves the hub running', async () => {
  const hub = await startHub();
  try {
    for (const [name, entry, stated] of [
      ['honest.3mf', PICTURE, 40 * MB],
      ['lying.3mf', PICTURE, 100],
      ['settings.3mf', SETTINGS, 100],
    ]) {
      const res = await fetch(`${hub.base}/api/library?name=${name}`, {
        method: 'POST',
        headers: { Origin: hub.base, Cookie: hub.admin },
        body: bomb(entry, 40 * MB, stated),
      });
      assert.ok(res.ok, `${name}: ${res.status}`);
    }
    // Pictures are read in the background; wait until each file was tried.
    const index = path.join(hub.dir, 'data', 'library', 'index.json');
    let items = [];
    for (let n = 0; n < 100 && !(items.length === 3 && items.every((i) => i.thumbTried)); n++) {
      await new Promise((resolve) => setTimeout(resolve, 50));
      items = JSON.parse(fs.readFileSync(index, 'utf8'));
    }
    assert.deepEqual(items.map((i) => [i.thumbTried, !!i.thumb]), [[true, false], [true, false], [true, false]]);
    for (const item of items) {
      const res = await hub.call(`/api/library/${item.id}/project`, { cookie: hub.admin });
      assert.deepEqual([res.status, res.data], [200, []]);
    }
    assert.equal((await hub.call('/api/health')).status, 200);
    assert.ok(hub.alive());
  } finally {
    await hub.stop();
  }
});

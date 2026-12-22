const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
const { PrintRequests } = require('../lib/print-requests');

// Tables newer than the versions these tests go back to.
const undoRecent = ['cost_settings', 'request_forecasts', 'print_attempt_events', 'print_attempts', 'print_dispatch_events', 'print_dispatches', 'request_queue_log', 'maintenance_audit', 'maintenance_files', 'maintenance_records', 'maintenance_plans', 'printer_meter', 'notifications', 'notification_prefs', 'push_keys', 'push_subscriptions']
  .map((table) => `DROP TABLE ${table};`).join(' ');

test('migration preserves existing request and its approval as version history', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'request-migration-'));
  let store = new ExpenseStore(dir);
  try {
    store.db.exec(undoRecent + 'DROP TABLE spool_contributions; DROP TABLE permission_audit; DROP VIEW asset_costs; DROP TABLE expense_context; DROP TABLE expense_categories; DROP VIEW installment_status; DROP TABLE installment_payments; DROP TABLE asset_installments; DROP TABLE asset_transfers; DROP TABLE reserve_basis; DROP TABLE printer_costs; DROP TABLE printer_ownership; DROP VIEW spool_charges; DROP TABLE spool_usage; DROP TABLE spool_assignments; DROP TABLE spool_reserves; DROP TABLE spool_debit_events; DROP TABLE spool_debits; DROP TABLE filament_telemetry; DROP TABLE display_settings; DROP TABLE job_filament_snapshots; DROP TABLE financial_party_assignments; DROP TABLE request_queue_events; DROP TABLE request_queue_state; DROP TABLE request_queue; DROP TABLE request_versions; ALTER TABLE expenses DROP COLUMN paid_by; ALTER TABLE financial_entries DROP COLUMN recipient_id; PRAGMA user_version = 3');
    store.db.prepare(`INSERT INTO print_requests VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run('req', 'owner', 'Part', '', 'approved', 'part.gcode', 'hash', Buffer.from('file'), 1, 100, 200, 'operator', 200, 'ok');
    store.db.close();
    store = new ExpenseStore(dir);
    const history = new PrintRequests(store.db).history('req');
    assert.equal(history.length, 1);
    assert.equal(history[0].decision, 'approved');
    assert.equal(history[0].decidedBy, 'operator');
    assert.equal(history[0].fileSha256, 'hash');
    assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 27);
    assert.equal(new PrintRequests(store.db).queue({ id: 'owner', role: 'viewer' }).items.length, 0);
  } finally { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('a printed request is closed: only an unfinished print can go to the queue again', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'request-printed-'));
  const store = new ExpenseStore(dir), requests = new PrintRequests(store.db);
  t.after(() => { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const admin = { id: 'admin', role: 'admin' }, ana = { id: 'ana', role: 'member' };
  const file = Buffer.from('; filament_type = PLA\n; filament used [g] = 10\n; estimated printing time = 1h\nG1 X1');
  const { id } = requests.create(ana, { title: 'Part', fileName: 'a.gcode', file });
  requests.decide(id, admin, { decision: 'approved', reason: '', version: 1 });
  const print = (job, outcome, certainty = 'confirmed') => store.db.prepare(`INSERT INTO print_attempts (job_id, outcome, certainty, request_id, owner_id, version, started_at)
    VALUES (?, ?, ?, ?, 'ana', 1, 1) ON CONFLICT(job_id) DO UPDATE SET outcome = excluded.outcome`).run(job, outcome, certainty, id);
  const revision = { version: 1, fileName: 'b.gcode', file, message: 'New' };

  print('one', 'printing');
  assert.throws(() => requests.enqueue(id, ana, { version: 1 }), { status: 409, message: /being printed/ });
  print('one', 'failed');
  assert.equal(requests.get(id).printOutcome, 'failed');
  assert.equal(requests.enqueue(id, ana, { version: 1 }).queued, true);
  requests.withdraw(id, ana, { version: 1, revision: requests.queueRevision() });

  print('two', 'completed');
  print('three', 'cancelled'); // a later try doesn't undo it
  assert.throws(() => requests.enqueue(id, ana, { version: 1 }), { status: 409, message: /already printed/ });
  assert.throws(() => requests.replace(id, ana, revision), { status: 409, message: /already printed/ });
  assert.throws(() => requests.cancel(id, ana, 1), { status: 409, message: /already printed/ });

  // Printing it again is a request of its own, with the same file and a new review.
  assert.throws(() => requests.copy(id, admin, 1), { status: 404 });
  assert.throws(() => requests.copy(id, ana, 2), { status: 409 });
  const again = requests.create(ana, { title: 'Part', ...requests.copy(id, ana, 1) });
  assert.deepEqual([again.status, again.version, again.fileSha256, again.printOutcome], ['pending', 1, requests.get(id).fileSha256, null]);
  assert.equal(requests.get(id).status, 'approved');

  requests.create(admin, { title: 'Other', fileName: 'c.gcode', file });
  assert.equal(requests.list(admin).length, 3);
  assert.deepEqual(requests.list(admin, { mine: true }).map((item) => item.title), ['Other']);
});

test('queue order is private, versioned and invalidated by replacing an approved file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'request-queue-'));
  const store = new ExpenseStore(dir), requests = new PrintRequests(store.db);
  const admin = { id: 'admin', role: 'admin' }, operator = { id: 'op', role: 'operator' }, a = { id: 'a', role: 'member' }, b = { id: 'b', role: 'member' };
  try {
    const first = requests.create(a, { title: 'Secret A', fileName: 'a.gcode', file: Buffer.from('; filament_type = PLA\n; filament used [g] = 10\n; estimated printing time = 1h\nG1 X1') });
    const second = requests.create(b, { title: 'Secret B', fileName: 'b.gcode', file: Buffer.from('; filament_type = PETG\n; filament used [g] = 12\n; estimated printing time = 2h\nG1 X1') });
    requests.decide(first.id, admin, { decision: 'approved', reason: '', version: 1, enqueue: true });
    requests.decide(second.id, admin, { decision: 'approved', reason: '', version: 1, enqueue: true });
    const initial = requests.queue(admin);
    assert.deepEqual(requests.queue(a).items[1], { position: 2, mine: false, ownerName: null, material: 'PETG', estimate: '2h', grams: 12, filament: null });
    assert.throws(() => requests.reorder(a, { revision: initial.revision, order: [second.id, first.id] }), /permission to reorder/);
    const next = requests.reorder(operator, { revision: initial.revision, order: [second.id, first.id] });
    assert.deepEqual(next.items.map((entry) => entry.id), [second.id, first.id]);
    assert.throws(() => requests.reorder(admin, { revision: initial.revision, order: [first.id, second.id], reason: 'Stale' }), /Queue changed/);
    assert.equal(store.db.prepare('SELECT COUNT(*) AS n FROM request_queue_events').get().n, 1);
    assert.equal(store.db.prepare('SELECT reason FROM request_queue_events').get().reason, '');
    requests.replace(first.id, a, { version: 1, fileName: 'new.gcode', file: Buffer.from('; filament_type = PLA\n; filament used [g] = 10\n; estimated printing time = 1h\nG1 X2'), message: 'Adjusted' });
    assert.deepEqual(requests.queue(admin).items.map((entry) => entry.id), [second.id]);
    assert.throws(() => requests.reorder(admin, { revision: next.revision, order: [first.id, second.id], reason: 'Stale' }), /Queue changed/);
    requests.decide(first.id, admin, { decision: 'approved', reason: '', version: 2, enqueue: true });
    assert.deepEqual(requests.queue(admin).items.map((entry) => entry.id), [second.id, first.id]);
    assert.throws(() => requests.cancel(first.id, b, 2), /cannot be cancelled/);
    const beforeCancel = requests.queue(admin).revision;
    assert.equal(requests.cancel(first.id, a, 2).status, 'cancelled');
    assert.deepEqual(requests.queue(admin).items.map((entry) => entry.id), [second.id]);
    assert.equal(requests.queue(admin).revision, beforeCancel + 1);
    assert.throws(() => requests.cancel(first.id, a, 2), /cannot be cancelled/);
  } finally { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});


test('request metadata and embedded preview follow the current file version', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'request-metadata-'));
  const store = new ExpenseStore(dir), requests = new PrintRequests(store.db);
  const owner = { id: 'owner', role: 'member' };
  try {
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const file = Buffer.from(`; thumbnail begin 2x2 12\n; ${png.toString('base64')}\n; thumbnail end\n; filament_type = PLA;PETG\n; filament used [g] = 12.5, 3.2\n; estimated printing time (normal mode) = 2h 5m\n`);
    const item = requests.create(owner, { title: 'Part', fileName: 'part.gcode', file });
    assert.equal(item.estimate, '2h 5m');
    assert.equal(item.material, 'PLA;PETG');
    assert.equal(item.grams, 15.7);
    assert.deepEqual(requests.thumbnail(item.id), png);
    requests.replace(item.id, owner, { version: 1, fileName: 'new.gcode', file: Buffer.from('; filament_type = ABS\n'), message: 'Changed material' });
    assert.equal(requests.get(item.id).material, 'ABS');
    assert.equal(requests.get(item.id).grams, null);
    assert.equal(requests.thumbnail(item.id), null);
  } finally { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});


test('3MF request uses the same embedded preview as the library', () => {
  const { zip } = require('../slicer/project-fixture');
  const { zipPreview } = require('../lib/library');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'request-3mf-'));
  const store = new ExpenseStore(dir), requests = new PrintRequests(store.db);
  try {
    const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    const file = zip({ 'Metadata/plate_1.png': png });
    const pathToFile = path.join(dir, 'model.3mf');
    fs.writeFileSync(pathToFile, file);
    const request = requests.create({ id: 'owner', role: 'member' }, { title: 'Part', fileName: 'part.3mf', file });
    assert.deepEqual(requests.thumbnail(request.id), png);
    assert.deepEqual(zipPreview(pathToFile), requests.thumbnail(request.id));
  } finally { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});


test('approval and queuing are separate, and atomic approval and queuing validates the current file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'request-enqueue-'));
  const store = new ExpenseStore(dir), requests = new PrintRequests(store.db);
  const owner = { id: 'owner', role: 'member' }, other = { id: 'other', role: 'member' }, operator = { id: 'operator', role: 'operator' };
  const sliced = Buffer.from('; filament_type = PLA\n; filament used [g] = 10\n; estimated printing time = 1h\nG1 X1');
  try {
    const item = requests.create(owner, { title: 'Part', fileName: 'part.gcode', file: sliced });
    requests.decide(item.id, operator, { decision: 'approved', reason: '', version: 1 });
    assert.equal(requests.queue(operator).items.length, 0);
    assert.throws(() => requests.enqueue(item.id, other, { version: 1 }), /Only the owner/);
    assert.throws(() => requests.enqueue(item.id, owner, { version: 2 }), /changed/);
    assert.equal(requests.enqueue(item.id, owner, { version: 1 }).queued, true);
    assert.throws(() => requests.enqueue(item.id, owner, { version: 1 }), /already/);
    const missing = requests.create(owner, { title: 'No estimates', fileName: 'bad.gcode', file: Buffer.from('G1 X1') });
    assert.throws(() => requests.decide(missing.id, operator, { decision: 'approved', reason: '', version: 1, enqueue: true }), /estimated time/);
    assert.equal(requests.get(missing.id).status, 'pending');
    const next = requests.create(owner, { title: 'Next', fileName: 'next.gx', file: sliced });
    assert.throws(() => requests.decide(next.id, operator, { decision: 'approved', reason: '', version: 2, enqueue: true }), /no longer pending/);
    assert.equal(requests.decide(next.id, operator, { decision: 'approved', reason: '', version: 1, enqueue: true }).queued, true);
  } finally { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});

test('databases from both branches that used version 16 reach the same schema and keep their data', () => {
  const undoLibrary = 'ALTER TABLE request_versions DROP COLUMN library_id; ALTER TABLE request_versions DROP COLUMN library_version;';
  const contribution = "INSERT INTO spool_contributions VALUES (1, 1, 'a', 1, 'nominal', NULL, '[]');";
  const audit = "INSERT INTO permission_audit VALUES (1, 1, 'x', 'a', 'a', 'b', 'b', NULL, NULL);";
  const cases = {
    'spools branch, 16': [`DROP TABLE permission_audit; ${undoLibrary} ${contribution} PRAGMA user_version = 16;`, 1, 0],
    'permissions branch, 16': [`DROP TABLE spool_contributions; ${undoLibrary} ${audit} PRAGMA user_version = 16;`, 0, 1],
    'library branch, 17': [`DROP TABLE spool_contributions; ${audit} PRAGMA user_version = 17;`, 0, 1],
    'interrupted halfway': [`${undoLibrary} ${contribution} PRAGMA user_version = 16;`, 1, 0],
  };
  const schema = (db) =>
    db.prepare("SELECT name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY name").all().map((r) => r.name)
      .concat(db.prepare('PRAGMA table_info(request_versions)').all().map((c) => c.name));
  for (const [name, [undo, contributions, entries]] of Object.entries(cases)) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'merged-migration-'));
    let store = new ExpenseStore(dir);
    try {
      const expected = schema(store.db);
      store.db.exec(undoRecent + undo);
      store.db.close();
      store = new ExpenseStore(dir);
      assert.deepEqual(schema(store.db), expected, name);
      assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 27, name);
      const count = (table) => store.db.prepare(`SELECT count(*) n FROM ${table}`).get().n;
      assert.deepEqual([count('spool_contributions'), count('permission_audit')], [contributions, entries], name);
    } finally { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
  }
});

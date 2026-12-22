// Taking a request out of the queue, its log, and what each person sees of the queue.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
const { PrintRequests } = require('../lib/print-requests');
const { PRESETS, can, routeClaims } = require('../lib/permissions');
const { startHub } = require('./start-hub');

const admin = { id: 'admin', role: 'admin' };
const operator = { id: 'op', role: 'operator' };
const ana = { id: 'ana', role: 'member' };
const bia = { id: 'bia', role: 'member' };
const gcode = (more = '') =>
  Buffer.from(
    `; filament_type = PETG\n; filament used [g] = 12.5\n; estimated printing time = 2h 5m\n; filament_settings_id = "Acme PETG @Acme X 0.4";"Acme PETG @Acme X 0.4";"Silky pink"\nG1 X1\n${more}`
  );

function local(run, options) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-withdrawal-'));
  const store = new ExpenseStore(dir);
  const requests = new PrintRequests(store.db, (id) => `name of ${id}`, options);
  // An approved request in the queue.
  const queued = (owner, title) => {
    const { id } = requests.create(owner, { title, notes: `${title} notes`, fileName: `${title}.gcode`, file: gcode(title) });
    return requests.decide(id, admin, { decision: 'approved', reason: '', version: 1, enqueue: true });
  };
  const ids = (actor = admin) => requests.queue(actor).items.map((item) => item.id);
  const now = (item) => ({ version: item.version, revision: requests.queueRevision() });
  try {
    run({ requests, db: store.db, queued, ids, now });
  } finally {
    store.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('the requester removes their own request, keeps the approval and can queue it again', () =>
  local(({ requests, queued, ids, now }) => {
    const [a, b, c] = [queued(ana, 'A'), queued(bia, 'B'), queued(ana, 'C')];
    const { revision } = requests.queue(ana);
    const before = Date.now();
    const out = requests.withdraw(a.id, ana, now(a));
    assert.deepEqual([out.status, out.version, out.decidedBy, out.queued], ['approved', 1, 'admin', false]);
    assert.deepEqual(ids(), [b.id, c.id]);
    assert.equal(requests.queueRevision(), revision + 1);
    assert.throws(() => requests.withdraw(a.id, ana, now(a)), { status: 409 }); // twice

    assert.equal(requests.enqueue(a.id, ana, { version: 1 }).queued, true);
    assert.deepEqual(ids(), [b.id, c.id, a.id]);
    const log = requests.queueHistory(a.id);
    assert.deepEqual(
      log.map((e) => [e.event, e.cause, e.actorId, e.version, e.fromPosition, e.toPosition]),
      [
        ['entered', 'approved', 'admin', 1, null, 1],
        ['left', 'withdrawn', 'ana', 1, 1, null],
        ['entered', 'enqueued', 'ana', 1, null, 3],
      ]
    );
    assert.ok(log[1].occurredAt >= before && log[1].occurredAt <= Date.now());
  }));

test('only administrators remove other people’s requests, and the permission can be granted', () =>
  local(({ requests, queued, ids, now }) => {
    const [a, b, c] = [queued(ana, 'A'), queued(bia, 'B'), queued(admin, 'C')];
    for (const actor of [bia, operator, { id: 'v', role: 'viewer' }])
      assert.throws(() => requests.withdraw(a.id, actor, now(a)), { status: 403 });
    const noSubmit = { claims: { 'requests:view': 'own', 'queue:view': 'own' }, printers: 'all' };
    assert.throws(() => requests.withdraw(a.id, { id: 'ana', permissions: noSubmit }, now(a)), { status: 403 });
    assert.deepEqual(ids(), [a.id, b.id, c.id]);
    requests.withdraw(a.id, admin, now(a));
    requests.withdraw(c.id, admin, now(c));
    assert.deepEqual(ids(), [b.id]);
    const claims = { ...PRESETS.operator.claims, 'queue:withdraw': 'all' };
    requests.withdraw(b.id, { id: 'op', permissions: { claims, printers: 'all' } }, now(b));
    assert.deepEqual(ids(), []);
    assert.deepEqual(['admin', 'operator', 'member', 'viewer'].map((role) => can({ role }, 'queue:withdraw')), [true, false, false, false]);
    assert.deepEqual(routeClaims('POST', ['print-requests', 'x', 'withdraw']), ['print:submit', 'queue:withdraw']);
  }));

test('a withdrawal and a reorder made from the same queue: the second one is refused', () =>
  local(({ requests, db, queued, ids, now }) => {
    const [a, b, c] = [queued(ana, 'A'), queued(bia, 'B'), queued(ana, 'C')];
    const { revision } = requests.queue(operator);
    requests.reorder(operator, { revision, order: [c.id, a.id, b.id], reason: 'Urgent' });
    assert.throws(() => requests.withdraw(a.id, ana, { version: 1, revision }), { status: 409 });
    assert.deepEqual(ids(), [c.id, a.id, b.id]);

    const stale = requests.queue(operator).revision;
    requests.withdraw(a.id, ana, now(a));
    assert.throws(() => requests.reorder(operator, { revision: stale, order: [a.id, b.id, c.id] }), { status: 409 });
    assert.deepEqual(ids(), [c.id, b.id]);
    const moves = (id) => requests.queueHistory(id).filter((e) => e.event === 'moved');
    assert.deepEqual(
      moves(c.id).map((e) => [e.cause, e.actorId, e.fromPosition, e.toPosition, e.reason]),
      [['reordered', 'op', 3, 1, 'Urgent']]
    );
    // Only those that changed place are recorded.
    requests.reorder(operator, { revision: requests.queueRevision(), order: [c.id, b.id] });
    assert.deepEqual([moves(c.id).length, moves(b.id).length], [1, 1]);

    assert.throws(() => requests.withdraw(b.id, bia, { version: 2, revision: requests.queueRevision() }), { status: 409 });
    for (const body of [{}, { version: 1 }, { version: 1, revision: '1' }])
      assert.throws(() => requests.withdraw(b.id, bia, body), /required/);
    // Nothing changes if it can't be recorded.
    db.exec('ALTER TABLE request_queue_log RENAME TO elsewhere');
    const kept = requests.queueRevision();
    assert.throws(() => requests.withdraw(b.id, bia, now(b)), /no such table/);
    assert.deepEqual([ids(), requests.queueRevision()], [[c.id, b.id], kept]);
  }));

test('a new version or a cancellation is recorded as leaving the queue', () =>
  local(({ requests, queued, ids }) => {
    const [a, b] = [queued(ana, 'A'), queued(ana, 'B')];
    assert.throws(() => requests.cancel(a.id, bia, 1), { status: 409 });
    assert.deepEqual(ids(), [a.id, b.id]); // a refused change leaves the queue alone
    requests.replace(a.id, ana, { fileName: 'a2.gcode', file: gcode('new'), version: 1, message: 'Thicker' });
    requests.cancel(b.id, ana, 1);
    const last = (id) => requests.queueHistory(id).at(-1);
    assert.deepEqual([last(a.id).cause, last(a.id).version, last(a.id).fromPosition], ['replaced', 1, 1]);
    assert.deepEqual([last(b.id).cause, last(b.id).actorId, last(b.id).fromPosition], ['cancelled', 'ana', 1]);
  }));

test('a request being sent to a printer stays in the queue', () => {
  const busy = new Set();
  local(({ requests, queued, ids, now }) => {
    const a = queued(ana, 'A');
    busy.add(a.id);
    for (const actor of [ana, admin])
      assert.throws(() => requests.withdraw(a.id, actor, now(a)), (err) => err.status === 409 && /sent to a printer/.test(err.message));
    assert.deepEqual(ids(), [a.id]);
    busy.clear();
    requests.withdraw(a.id, ana, now(a));
    assert.deepEqual(ids(), []);
  }, { dispatching: (id) => busy.has(id) });
});

test('others’ requests show who asked and what the print takes, never what it is', () =>
  local(({ requests, queued }) => {
    const [a, b] = [queued(ana, 'Secret'), queued(bia, 'Mine')];
    const summary = { material: 'PETG', estimate: '2h 5m', grams: 12.5, filament: 'Acme PETG, Silky pink' };
    assert.deepEqual(requests.queue(bia).items, [
      { position: 1, mine: false, ownerName: 'name of ana', ...summary },
      { position: 2, mine: true, ownerName: 'name of bia', ...summary, id: b.id, title: 'Mine', version: 1 },
    ]);
    assert.deepEqual(requests.queue(operator).items[0], {
      position: 1, ownerId: 'ana', ownerName: 'name of ana', ...summary, id: a.id, title: 'Secret', version: 1,
    });
  }));

test('the file is read once per content, and a new version is read again', () =>
  local(({ requests, queued }) => {
    const a = queued(ana, 'A');
    queued(bia, 'B');
    let reads = 0;
    const prepare = requests.db.prepare.bind(requests.db);
    requests.db.prepare = (sql) => {
      if (sql.includes('substr(file_data')) reads++;
      return prepare(sql);
    };
    for (let i = 0; i < 5; i++) requests.queue(ana);
    assert.equal(reads, 0);
    const next = requests.replace(a.id, ana, { fileName: 'a.gcode', file: Buffer.from('; filament_type = ABS\n'), version: 1, message: 'x' });
    assert.deepEqual([next.material, reads], ['ABS', 1]);
  }));

test('a database at version 22 keeps its queue and gets its earlier moves', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'queue-migration-'));
  let store = new ExpenseStore(dir);
  try {
    let requests = new PrintRequests(store.db);
    const make = (title) => {
      const { id } = requests.create(ana, { title, fileName: 'x.gcode', file: gcode(title) });
      return requests.decide(id, admin, { decision: 'approved', reason: '', version: 1, enqueue: true }).id;
    };
    const [a, b, c] = ['A', 'B', 'C'].map(make);
    requests.reorder(operator, { revision: 3, order: [b, a, c], reason: 'Rush' });
    store.db.exec('DROP TABLE request_forecasts; DROP TABLE cost_settings; DROP TABLE request_queue_log; PRAGMA user_version = 22;');
    store.db.close();
    store = new ExpenseStore(dir);
    requests = new PrintRequests(store.db);
    assert.equal(store.db.prepare('PRAGMA user_version').get().user_version, 27);
    assert.deepEqual(requests.queue(admin).items.map((item) => item.id), [b, a, c]);
    assert.equal(requests.queueRevision(), 4);
    const [move, ...rest] = requests.queueHistory(a);
    assert.deepEqual(rest, []);
    assert.deepEqual([move.event, move.version, move.actorId, move.fromPosition, move.toPosition, move.reason], ['moved', 1, 'op', 1, 2, 'Rush']);
    assert.deepEqual(requests.queueHistory(c), []);
    requests.withdraw(a, ana, { version: 1, revision: 4 });
    assert.deepEqual(requests.queue(admin).items.map((item) => item.id), [b, c]);
    store.db.close();
    store = new ExpenseStore(dir); // once is enough
    assert.equal(new PrintRequests(store.db).queueHistory(a).length, 2);
  } finally {
    store.db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('over the API: order, privacy in answers and events, and withdrawal by each role', async () => {
  const hub = await startHub();
  const streams = [];
  try {
    const signIn = async (username, role) => {
      const password = 'some-password-1';
      await hub.call('/api/users', { cookie: hub.admin, body: { username, password, role } });
      const { cookie } = await hub.call('/api/auth/login', { body: { username, password } });
      const stop = new AbortController();
      const res = await fetch(`${hub.base}/api/events`, { headers: { Cookie: cookie }, signal: stop.signal });
      const user = { cookie, seen: '' };
      (async () => {
        for await (const chunk of res.body) user.seen += Buffer.from(chunk).toString();
      })().catch(() => {});
      streams.push(stop);
      return user;
    };
    const [a, b, op] = [await signIn('ana', 'member'), await signIn('bia', 'member'), await signIn('oto', 'operator')];
    const submit = async (user, title) => {
      const body = { title, notes: `${title} notes`, fileName: `${title}.gcode`, fileBase64: gcode(title).toString('base64') };
      const { data } = await hub.call('/api/print-requests', { cookie: user.cookie, body });
      const decided = await hub.call(`/api/print-requests/${data.id}/decision`, {
        cookie: hub.admin,
        body: { decision: 'approved', reason: '', version: 1, enqueue: true, cost: { pending: true } },
      });
      assert.equal(decided.status, 200);
      return data;
    };
    const first = await submit(a, 'ConfidentialVase'),
      second = await submit(b, 'Bracket');
    const queue = async (user) => (await hub.call('/api/print-requests/queue', { cookie: user.cookie })).data;
    const order = async (user) => (await queue(user)).items.map((item) => [item.ownerName, item.mine]);
    assert.deepEqual(await order(a), [['ana', true], ['bia', false]]);
    const { revision } = await queue(op);
    const moved = await hub.call('/api/print-requests/queue', {
      method: 'PUT', cookie: op.cookie, body: { revision, order: [second.id, first.id] },
    });
    assert.equal(moved.status, 200);
    assert.deepEqual(await order(a), [['bia', false], ['ana', true]]);
    assert.deepEqual(await order(b), [['bia', true], ['ana', false]]);

    const withdraw = async (user, item, change = {}) =>
      hub.call(`/api/print-requests/${item.id}/withdraw`, {
        cookie: user.cookie, body: { version: 1, revision: (await queue(op)).revision, ...change },
      });
    assert.equal((await withdraw(b, first)).status, 404); // as if it weren't there
    assert.equal((await withdraw(op, first)).status, 403);
    assert.equal((await withdraw(a, first, { revision })).status, 409);
    const out = await withdraw(a, first);
    assert.deepEqual([out.status, out.data.status, out.data.queued], [200, 'approved', false]);
    assert.equal((await withdraw({ cookie: hub.admin }, second)).status, 200);
    assert.deepEqual((await queue(b)).items, []);
    const again = await hub.call(`/api/print-requests/${first.id}/enqueue`, { cookie: a.cookie, body: { version: 1 } });
    assert.equal(again.data.queued, true);

    const shown = JSON.stringify(await queue(b));
    assert.match(shown, /"ownerName":"ana"/);
    // Six changes: two approvals, a reorder, two withdrawals and one back in.
    const events = (user) => user.seen.split('event: queue\ndata: {}\n\n').length - 1;
    for (let i = 0; i < 100 && events(b) < 6; i++) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(events(b), 6);
    for (const text of [shown, b.seen]) {
      assert.ok(!text.includes('ConfidentialVase'));
      assert.ok(!text.includes(first.id));
    }
  } finally {
    streams.forEach((stop) => stop.abort());
    await hub.stop();
  }
});

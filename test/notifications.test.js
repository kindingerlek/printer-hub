// RF-08: the bell, its states and push messages.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
const { Notifications } = require('../lib/notifications');
const { Push } = require('../lib/push');
const { describeNotification } = require('../lib/notification-text');
const { startHub } = require('./start-hub');

function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notes-'));
  const { db } = new ExpenseStore(dir);
  const pushed = [];
  const notes = new Notifications(db, { push: (n) => pushed.push(n.user) });
  const list = (user, filter = 'inbox') => notes.list(user, filter, () => true);
  return { db, notes, pushed, list, done: () => { db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const due = (stage = '1') => ({ key: 'maintenance:x', type: 'maintenance.due', stage, params: { title: 'Oil' }, link: '#maintenance/plan/x', action: true });

test('seeing, archiving or snoozing leaves the action pending until its cause is settled', () => {
  const { notes, list, pushed, done } = setup();
  try {
    notes.raise(due(), ['a', 'b']);
    notes.raise(due(), ['a', 'b']); // the same news again
    assert.deepEqual(pushed, ['a', 'b']);
    const [item] = list('a').items;
    assert.deepEqual([list('a').unread, item.read, item.pending], [1, false, true]);
    notes.seen('a', [item]);
    assert.deepEqual([list('a').unread, list('a').items[0].read], [1, false]); // showing it isn't acting on it
    notes.act('a', item.id, { action: 'archive' });
    assert.deepEqual([list('a').items.length, list('a', 'archived').items.length, list('a', 'pending').items.length], [0, 1, 1]);
    notes.act('a', item.id, { action: 'snooze', until: Date.now() + 1000 });
    assert.deepEqual([list('a', 'snoozed').items.length, list('a', 'pending').items.length], [1, 1]);
    notes.resolve('maintenance:x');
    for (const user of ['a', 'b']) {
      assert.equal(list(user).items.length, 0); // nothing left to do, so out of the inbox
      const [after] = list(user, 'archived').items;
      assert.deepEqual([after.pending, after.resolved, after.read, after.snoozedUntil, list(user).unread], [false, true, true, null, 0]);
    }
    notes.raise(due(), ['a']); // undone: the same action is needed again
    assert.equal(list('a').items[0].pending, true);
  } finally { done(); }
});

test('snoozed ones return as unseen, and news in between waits for that time', () => {
  const { notes, list, pushed, done } = setup();
  try {
    const now = Date.now();
    notes.raise(due(), ['a'], now);
    const { id } = list('a').items[0];
    notes.act('a', id, { action: 'snooze', until: now + 5000 }, now);
    notes.raise(due('2'), ['a'], now + 1000);
    assert.deepEqual([list('a').items.length, pushed.length], [0, 1]);
    notes.wake(now + 4000);
    assert.equal(list('a').items.length, 0);
    notes.wake(now + 5000);
    assert.deepEqual([list('a').unread, pushed.length], [1, 2]);
    for (const until of [now - 1, undefined, 'x', now + 1e12]) assert.throws(() => notes.act('a', id, { action: 'snooze', until }, now), /later time/);
    assert.throws(() => notes.act('a', id, { action: 'constructor' }), /Invalid/);
    assert.throws(() => notes.act('b', id, { action: 'archive' }), { status: 404 });
  } finally { done(); }
});

test('showing one that only informs marks it as seen, unless there is news since', () => {
  const { notes, list, done } = setup();
  try {
    const low = (stage) => ({ key: 'spool:1', type: 'spool.low', stage, params: {}, link: '#spools' });
    notes.raise(low('1'), ['a', 'b'], 1000);
    const { items } = list('a');
    notes.raise(low('2'), ['a', 'b'], 2000);
    notes.seen('a', items);
    assert.equal(list('a').unread, 1);
    notes.seen('b', list('a').items);
    assert.deepEqual([list('a').unread, list('b').unread], [1, 1]); // someone else's
    notes.seen('a', list('a').items);
    assert.deepEqual([list('a').unread, list('b').unread], [0, 1]);
    for (const bad of [undefined, [null], [{ id: 1 }], [{ id: 'x', at: 1 }]]) assert.throws(() => notes.seen('a', bad), /Invalid/);
  } finally { done(); }
});

test('the inbox empties itself a day after what only informs is seen', () => {
  const { notes, list, done } = setup();
  try {
    const hour = 3600 * 1000, now = Date.now();
    const print = (id) => ({ key: `job:${id}`, type: 'print.finished', stage: '1', params: {}, link: '#jobs' });
    notes.raise(due(), ['a'], now - 5000);
    notes.raise(print(1), ['a'], now - 2000);
    notes.raise(print(2), ['a'], now - 1000);
    assert.deepEqual(list('a').items.map((n) => n.pending), [true, false, false]); // what needs them first
    const seen = list('a').items.find((n) => n.type === 'print.finished');
    notes.seen('a', [seen], now);
    notes.tidy(now + 24 * hour - 1);
    assert.equal(list('a').items.length, 3);
    notes.tidy(now + 24 * hour);
    assert.deepEqual([list('a').items.length, list('a', 'archived').items.map((n) => n.id)], [2, [seen.id]]); // unseen and pending stay
    // Taken back to the inbox, it gets another day.
    notes.act('a', seen.id, { action: 'unarchive' }, now + 30 * hour);
    notes.tidy(now + 40 * hour);
    assert.equal(list('a').items.length, 3);
    notes.tidy(now + 54 * hour);
    assert.equal(list('a').items.length, 2);
    // One that still needs an action comes back unseen.
    const task = list('a').items[0];
    notes.act('a', task.id, { action: 'archive' });
    notes.act('a', task.id, { action: 'unarchive' });
    assert.equal(list('a').items[0].read, false);
  } finally { done(); }
});

test('older notifications get a link to their item', () => {
  const { notes, list, done } = setup();
  try {
    notes.raise({ key: 'job:j1', type: 'print.finished', stage: '1', params: {}, link: '#jobs' }, ['a']);
    notes.raise({ key: 'spool:s1', type: 'spool.low', stage: 'low', params: {}, link: '#control/one' }, ['a']);
    const links = () => list('a').items.map((n) => n.link).sort();
    for (let i = 0; i < 2; i++) { // once is enough
      new notes.constructor(notes.db);
      assert.deepEqual(links(), ['#control/one/spool/s1', '#jobs/print/j1']);
    }
  } finally { done(); }
});

test('turned off events are not made, other recipients replace the old ones, old ones go away', () => {
  const { notes, list, done } = setup();
  try {
    notes.setPrefs('a', [{ type: 'maintenance.due', bell: false, push: true }]);
    notes.raise(due(), ['a', 'b']);
    assert.deepEqual([list('a').items.length, list('b').items.length], [0, 1]);
    notes.raise(due('2'), ['c']);
    assert.deepEqual([list('b').items.length, list('c').items.length], [0, 1]);
    const later = Date.now() + 91 * 24 * 3600 * 1000;
    notes.purge(later);
    assert.equal(list('c').items.length, 1); // still pending
    notes.resolve('maintenance:x');
    notes.purge(later);
    assert.equal(list('c').items.length, 0);
    assert.throws(() => notes.setPrefs('a', [{ type: 'nope', bell: true, push: true }]), /Invalid/);
  } finally { done(); }
});

test('muting one turns off its kind for that person and archives the others like it', () => {
  const { notes, list, pushed, done } = setup();
  try {
    const print = (id) => ({ key: `job:${id}`, type: 'print.finished', stage: '1', params: {}, link: '#jobs' });
    for (const id of [1, 2, 3]) notes.raise(print(id), ['a', 'b']);
    notes.raise(due(), ['a']);
    const same = list('a').items.filter((n) => n.type === 'print.finished');
    notes.act('a', same[1].id, { action: 'snooze', until: Date.now() + 5000 });
    assert.throws(() => notes.act('b', same[0].id, { action: 'mute' }), { status: 404 });
    notes.act('a', same[0].id, { action: 'mute' });
    assert.deepEqual(list('a').items.map((n) => n.type), ['maintenance.due']);
    assert.deepEqual([list('a').unread, list('a').snoozed, list('a', 'archived').items.length], [1, 0, 3]);
    const { bell, push } = notes.wants('a', 'print.finished');
    assert.deepEqual([bell, push, notes.wants('a', 'maintenance.due').bell], [false, false, true]);
    pushed.length = 0;
    notes.raise(print(4), ['a', 'b']);
    notes.wake(Date.now() + 6000);
    assert.deepEqual([pushed, list('a').items.length, list('b').items.length], [['b'], 1, 4]);
  } finally { done(); }
});

test('push only goes to real push services, while the session lasts', async () => {
  const { db, done } = setup();
  try {
    const sent = [];
    let answer = null, alive = true;
    const push = new Push(db, { sessionAlive: () => alive, log: () => {}, send: async (sub, payload) => { sent.push([sub.endpoint, JSON.parse(payload)]); if (answer) throw Object.assign(new Error('no'), { statusCode: answer }); } });
    const keys = { p256dh: Buffer.alloc(65, 4).toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') };
    const endpoint = 'https://fcm.googleapis.com/fcm/send/abc';
    for (const bad of ['http://fcm.googleapis.com/x', 'https://192.168.1.1/x', 'https://fcm.googleapis.com.example.test/x', 'https://fcm.googleapis.com:8443/x', 'https://u@fcm.googleapis.com/x', 'nope', undefined])
      assert.throws(() => push.subscribe('a', 's1', { endpoint: bad, keys }), /push/, String(bad));
    assert.throws(() => push.subscribe('a', 's1', { endpoint, keys: { p256dh: 'x', auth: 'y' } }), /Invalid/);
    push.subscribe('a', 's1', { endpoint, keys });
    await push.notify('a', { title: 'Hi' });
    await push.notify('b', { title: 'Hi' });
    assert.deepEqual(sent, [[endpoint, { title: 'Hi' }]]);
    answer = 500; await push.notify('a', {});
    answer = 410; await push.notify('a', {});
    await push.notify('a', {});
    assert.equal(sent.length, 3); // gone after the 410
    push.subscribe('a', 's1', { endpoint, keys });
    alive = false; await push.notify('a', {});
    assert.equal(db.prepare('SELECT COUNT(*) n FROM push_subscriptions').get().n, 0);
    assert.equal(new Push(db, {}).publicKey, push.publicKey); // the keys last
  } finally { done(); }
});

test('texts read well in both languages', () => {
  const pt = require('../locales/pt-BR.json');
  const t = (key, values = {}) => (pt[key] || key).replace(/{{(\w+)}}/g, (_m, name) => values[name]);
  const say = (params) => describeNotification({ type: 'maintenance.due', params: { title: 'Óleo', printer: 'Kobra', ...params } }, { t, today: '2026-12-21', locale: 'pt-BR' });
  assert.deepEqual(say({ dueDate: '2026-12-28', dueHours: 1200 }), { title: 'Óleo · Kobra', body: 'Vence em 28/12/2026 · Vence com 1.200 h de impressão' });
  assert.equal(say({ dueDate: '2026-12-21' }).body, 'Vence hoje');
  assert.equal(say({ dueDate: '2026-12-01' }).body, 'Atrasada desde 01/12/2026');
});

test('over the API: maintenance and requests reach the right people and settle', async () => {
  let hub = await startHub({ printers: ['one'] });
  try {
    let cookie = hub.admin;
    const account = async (username, claims) => {
      const password = `${username}-password-1`;
      const { data } = await hub.call('/api/users', { cookie, body: { username, password, role: 'member', permissions: { claims, printers: 'all' } } });
      return { id: data.id, cookie: (await hub.call('/api/auth/login', { body: { username, password } })).cookie };
    };
    const inbox = async (who, filter = 'inbox') => (await hub.call(`/api/notifications?filter=${filter}`, { cookie: who })).data;
    const sees = { 'printers:view': 'all', 'maintenance:view': 'all' };
    const owner = await account('ownerone', sees);
    const author = await account('authorone', { 'requests:view': 'own', 'print:submit': 'all' });
    await hub.call(`/api/users/${owner.id}`, { cookie, method: 'PATCH', body: { partner: true } });
    await hub.call('/api/printer-assets', { cookie, body: { action: 'ownership', printer: 'one', revision: 0, owners: [{ id: owner.id, weight: '1' }] } });

    // Due yesterday, so its reminder is due whatever time it is.
    const yesterday = new Date(Date.now() - 24 * 3600 * 1000);
    const date = `${yesterday.getFullYear()}-${String(yesterday.getMonth() + 1).padStart(2, '0')}-${String(yesterday.getDate()).padStart(2, '0')}`;
    const plan = (await hub.call('/api/maintenance/plans', { cookie, body: { printer: 'one', title: 'Belts', date } })).data;
    const [note] = (await inbox(owner.cookie)).items;
    assert.deepEqual([note.params.title, note.pending, note.link], ['Belts', true, `#maintenance/plan/${plan.id}`]);
    assert.equal((await inbox(cookie)).items.length, 0); // not an owner

    // Losing access hides it, getting it back shows it again.
    const allow = (claims) => hub.call(`/api/users/${owner.id}`, { cookie, method: 'PATCH', body: { permissions: { claims, printers: 'all' } } });
    await allow({ 'printers:view': 'all' });
    // What's left is being told about the change of access itself.
    assert.deepEqual([(await inbox(owner.cookie)).items.map((n) => n.type), (await inbox(owner.cookie)).unread], [['account.access'], 1]);
    await allow(sees);
    assert.ok((await inbox(owner.cookie)).items.some((n) => n.id === note.id));
    assert.equal((await hub.call(`/api/notifications/${note.id}`, { cookie: author.cookie, body: { action: 'archive' } })).status, 404);

    // Choosing other people moves it to them.
    const me = (await hub.call('/api/auth/me', { cookie })).data.user;
    const edited = await hub.call(`/api/maintenance/plans/${plan.id}`, { cookie, method: 'PATCH', body: { ...plan, date, recipients: [me.id] } });
    assert.equal(edited.status, 200);
    assert.deepEqual([(await inbox(owner.cookie)).pending, (await inbox(cookie)).pending], [0, 1]);

    const request = (await hub.call('/api/print-requests', { cookie: author.cookie, body: { title: 'Part', fileName: 'part.stl', fileBase64: Buffer.from('solid').toString('base64') } })).data;
    assert.equal((await inbox(author.cookie)).items.length, 0);
    const pending = (await inbox(cookie, 'pending')).items;
    assert.deepEqual(pending.map((n) => n.type).sort(), ['maintenance.due', 'request.review']);

    // A restart neither repeats nor loses anything.
    await hub.stop({ keep: true });
    hub = await startHub({ printers: ['one'], dir: hub.dir });
    assert.equal((await inbox(cookie, 'pending')).items.length, 2);

    await hub.call(`/api/print-requests/${request.id}/decision`, { cookie, body: { decision: 'rejected', reason: 'No', version: 1 } });
    assert.deepEqual((await inbox(cookie, 'pending')).items.map((n) => n.type), ['maintenance.due']);
    await hub.call(`/api/print-requests/${request.id}/file`, { cookie: author.cookie, method: 'PUT', body: { version: 1, message: 'Fixed', fileName: 'part.stl', fileBase64: Buffer.from('solid 2').toString('base64') } });
    assert.equal((await inbox(cookie, 'pending')).items.length, 2);
    const revision = edited.data.revision;
    assert.equal((await hub.call(`/api/maintenance/plans/${plan.id}/complete`, { cookie, body: { requestId: 'complete-belts-00001', revision } })).status, 201);
    assert.deepEqual((await inbox(cookie, 'pending')).items.map((n) => n.type), ['request.review']);

    const settings = (await hub.call('/api/notifications/settings', { cookie: author.cookie })).data;
    // Only what this account could be told about: its own requests and access.
    assert.deepEqual(settings.types.map((p) => p.type), ['request.decided', 'request.enqueue', 'queue.moved', 'queue.next', 'request.print', 'account.login', 'account.access']);
    assert.equal((await hub.call('/api/notifications/subscribe', { cookie, body: { endpoint: 'https://127.0.0.1/x', keys: {} } })).status, 400);
  } finally { await hub.stop(); }
});

test('a print that ends and a low roll make one notification each, and the hours stay', async () => {
  const hub = await startHub({ printers: [{ id: 'sim', name: 'Sim', type: 'mock', startPrinting: true }] });
  try {
    const cookie = hub.admin;
    const wait = async (check) => {
      for (let i = 0; i < 100; i++) {
        const value = await check();
        if (value) return value;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error('timed out');
    };
    const jobs = async () => (await hub.call('/api/jobs', { cookie })).data;
    const inbox = async () => (await hub.call('/api/notifications', { cookie })).data.items;
    await wait(async () => (await jobs()).some((j) => j.printSeconds > 0));
    await hub.call('/api/printers/sim/cancel', { cookie, method: 'POST' });
    const [note] = await wait(async () => ((await inbox()).length ? inbox() : null));
    assert.deepEqual([note.type, note.params.outcome, note.pending], ['print.finished', 'cancelled', false]);

    const roll = (grams) => hub.call('/api/spools', { cookie, body: { printerId: 'sim', slot: 0, capacityGrams: 1000, remainingGrams: grams } });
    const low = (await roll(90)).data;
    assert.ok(low.id, JSON.stringify(low));
    const count = async () => (await inbox()).filter((n) => n.type === 'spool.low').length;
    assert.equal(await count(), 1);
    await hub.call('/api/notifications/seen', { cookie, body: { items: await inbox() } });
    await hub.call(`/api/spools/${low.id}`, { cookie, method: 'PATCH', body: { remainingGrams: 80 } });
    assert.equal((await inbox()).filter((n) => !n.read).length, 0);
    await roll(100); // exactly 10% isn't low, and the low one is gone
    assert.equal(await count(), 0);
    const archived = (await hub.call('/api/notifications?filter=archived', { cookie })).data.items;
    assert.deepEqual(archived.map((n) => [n.type, n.resolved]), [['spool.low', true]]);

    const [job] = await jobs();
    const meter = async () => (await hub.call('/api/maintenance/meter/sim', { cookie })).data;
    const { hours } = await meter();
    assert.ok(hours > 0);
    assert.equal((await hub.call(`/api/jobs/${job.id}`, { cookie, method: 'DELETE' })).status, 200);
    assert.deepEqual([(await meter()).hours, (await meter()).entries.map((e) => e.kind)], [hours, ['log']]);
  } finally { await hub.stop(); }
});

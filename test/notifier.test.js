// Which events make a notification, for whom, and when they are over.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
const { Attempts } = require('../lib/attempts');
const { FilamentAssessment } = require('../lib/filament-assessment');
const { FilamentTelemetry } = require('../lib/filament-telemetry');
const { SpoolDebits } = require('../lib/spool-debits');
const { Notifications } = require('../lib/notifications');
const { Notifier } = require('../lib/notifier');
const { PrintRequests } = require('../lib/print-requests');
const { JobLog } = require('../lib/jobs');
const { NOTIFICATION_GROUPS, TYPES, byType, defaultsFor } = require('../lib/notification-catalog');
const { describeNotification } = require('../lib/notification-text');
const { CLAIMS, PRESETS } = require('../lib/permissions');
const { startHub } = require('./start-hub');

const MIN = 60 * 1000;
const sliced = Buffer.from('; filament_type = PLA\n; estimated printing time (normal mode) = 1h 2m\n; total filament used [g] = 12.5\nG1\n');

function setup({ rolls = [] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'notifier-'));
  const expenses = new ExpenseStore(dir);
  const people = ['admin', 'operator', 'member', 'viewer'].map((role) => ({ id: role, username: role, role }));
  const defaults = (user, type) => defaultsFor(people.find((u) => u.id === user)?.role, type);
  const build = () => {
    const notifications = new Notifications(expenses.db, { defaults });
    return { notifications, notifier: new Notifier({ notifications, users: () => people, printers: () => [printer], rolls: () => rolls, jobs, requests, library: null, expenses }) };
  };
  const printer = { id: 'p', name: 'Kobra', online: true, status: 'idle', job: null, temps: {}, slots: null };
  const jobs = new JobLog(dir);
  const requests = new PrintRequests(expenses.db);
  const hub = { expenses, people, printer, jobs, requests, rolls, ...build() };
  hub.restart = () => Object.assign(hub, build());
  const { db } = expenses;
  const attempts = new Attempts(db, { requests, assessment: new FilamentAssessment(db), telemetry: new FilamentTelemetry(db), debits: new SpoolDebits(db, {}) });
  hub.attempts = attempts;
  jobs.on('opened', (job) => { attempts.opened(job, { sha256: hub.printed }); hub.notifier.jobOpened(job); });
  jobs.on('job', (job) => attempts.sync(job));
  jobs.on('job', (job) => hub.notifier.jobChanged(job, () => ['admin', 'operator', 'viewer']));
  hub.update = (patch, now) => {
    Object.assign(printer, patch);
    jobs.observe(printer);
    hub.notifier.observe(printer, now);
  };
  hub.types = (user, filter = 'inbox') => hub.notifications.list(user, filter, () => true).items.map((n) => n.type).sort();
  hub.find = (user, type) => ['inbox', 'archived'].flatMap((f) => hub.notifications.list(user, f, () => true).items).find((n) => n.type === type);
  hub.done = () => { expenses.db.close(); fs.rmSync(dir, { recursive: true, force: true }); };
  return hub;
}
const printing = (progress, more = {}) => ({ online: true, status: 'printing', error: null, job: { file: 'part.gcode', progress, layer: progress, ...more } });

test('the catalog is complete: claims, roles, words and translations', () => {
  const pt = require('../locales/pt-BR.json');
  assert.equal(new Set(TYPES).size, TYPES.length);
  for (const group of NOTIFICATION_GROUPS)
    for (const text of [group.label, ...group.types.flatMap((e) => [e.label])]) if (text) assert.ok(pt[text], text);
  const params = { dueDate: '2026-12-21', cents: 100, total: 200, free: 1, currency: 'BRL', position: 1, percent: 1, grams: 1, slot: 1, minutes: 30, nozzle: 200, bed: 60 };
  for (const type of TYPES) {
    const { access, bell, push } = byType.get(type);
    assert.ok(access === null || CLAIMS.some((c) => c.id === access), type);
    assert.ok(bell.length && push.every((role) => bell.includes(role)), type);
    const unknown = [];
    for (const more of [{}, { error: 'x', failed: true, missing: true, password: true, cents: null }, { kind: 'reversal' }, { dueDate: '2026-12-01' },
      ...['approved', 'rejected'].map((decision) => ({ decision })), ...['added', 'removed'].map((change) => ({ change })),
      ...['printing', 'completed', 'failed', 'cancelled'].map((outcome) => ({ outcome }))]) {
      const t = (key) => { if (!pt[key] && key !== 'x') unknown.push(key); return key; };
      describeNotification({ type, params: { ...params, ...byType.get(type).example } }, { t, today: '2026-12-21', locale: 'pt-BR' });
      const { title } = describeNotification({ type, params: { ...params, ...more } }, { t, today: '2026-12-21', locale: 'pt-BR' });
      assert.notEqual(title, 'Printer Hub', type);
    }
    assert.deepEqual(unknown, [], type);
  }
  // Staff can see everything they get by default.
  for (const type of TYPES)
    for (const role of byType.get(type).bell.filter((r) => ['admin', 'operator'].includes(r))) {
      const { access } = byType.get(type);
      assert.ok(!access || PRESETS[role].claims[access], `${role} ${type}`);
    }
});

test('preferences start from the role and only differences are kept', () => {
  const { notifications, people, expenses, done } = setup();
  try {
    const pref = (user, type) => notifications.wants(user, type);
    assert.deepEqual([pref('operator', 'print.started').bell, pref('admin', 'print.started').bell, pref('member', 'print.paused').bell], [true, false, false]);
    notifications.setPrefs('member', [{ type: 'print.paused', bell: true, push: false }]);
    const rows = () => expenses.db.prepare('SELECT COUNT(*) n FROM notification_prefs').get().n;
    assert.deepEqual([pref('member', 'print.paused').bell, rows()], [true, 1]);
    notifications.setPrefs('member', [{ type: 'print.paused', bell: false, push: false }]);
    assert.equal(rows(), 0);
    people.find((u) => u.id === 'member').role = 'operator'; // promoted
    assert.equal(pref('member', 'print.paused').bell, true);
  } finally { done(); }
});

test('a pause is told to the others and ends when the print goes on', () => {
  const hub = setup();
  try {
    hub.update(printing(5));
    assert.deepEqual([hub.types('operator'), hub.types('admin'), hub.types('member')], [['print.started'], [], []]);
    hub.notifier.acted('p', 'pause', 'operator');
    hub.update({ status: 'paused' });
    assert.deepEqual([hub.types('operator'), hub.types('admin')], [['print.started'], ['print.paused']]);
    hub.update({ online: false, status: 'offline' }); // a blip settles nothing
    hub.update({ online: true, status: 'paused' });
    assert.equal(hub.find('admin', 'print.paused').resolved, false);
    hub.update(printing(6));
    assert.equal(hub.find('admin', 'print.paused').resolved, true);
    assert.deepEqual(hub.types('operator'), ['print.resumed', 'print.started']);
    hub.update({ status: 'completed' });
    assert.deepEqual(hub.types('operator'), ['print.finished']); // the end replaces the rest
  } finally { hub.done(); }
});

test('offline and stuck prints are told after a while, once, also across a restart', () => {
  const hub = setup();
  try {
    const now = Date.now();
    hub.update(printing(5, { elapsed: 60, remaining: 600 }), now);
    hub.update({}, now + 29 * MIN);
    assert.deepEqual(hub.types('admin'), []);
    hub.update({}, now + 30 * MIN);
    assert.deepEqual(hub.types('admin'), ['print.stalled']);
    hub.update({ online: false, status: 'offline' }, now + 31 * MIN);
    hub.notifier.sweep(now + 32 * MIN);
    assert.deepEqual(hub.types('admin'), ['print.stalled']);
    hub.notifier.sweep(now + 33 * MIN);
    assert.deepEqual(hub.types('admin'), ['print.stalled', 'printer.lost']);
    hub.restart();
    hub.notifier.sweep(now + 34 * MIN);
    assert.equal(hub.notifications.list('admin', 'inbox', () => true).items.length, 2);
    hub.update(printing(9), now + 40 * MIN);
    assert.deepEqual(hub.types('admin'), []); // back and moving; seen offline only since the restart
    // Very long prints are given longer.
    hub.update(printing(9, { elapsed: 100 * 3600, remaining: 100 * 3600 }), now + 41 * MIN);
    hub.update({}, now + 90 * MIN);
    assert.deepEqual(hub.types('admin'), []);
  } finally { hub.done(); }
});

test('errors, heaters left on and a printer that comes back', () => {
  const hub = setup();
  try {
    const now = Date.now();
    hub.update({}, now);
    hub.update({ status: 'error', error: 'Jam' }, now);
    hub.update({ status: 'idle', error: null }, now + 5000); // only a moment
    hub.notifier.sweep(now + MIN);
    assert.deepEqual(hub.types('admin'), []);
    hub.update({ status: 'error', error: 'Jam' }, now + MIN);
    hub.notifier.sweep(now + 2 * MIN);
    assert.deepEqual(hub.types('admin'), ['printer.error']);
    hub.update({ status: 'idle', temps: { bed: { cur: 60, target: 60 } } }, now + 3 * MIN);
    assert.deepEqual(hub.types('admin'), []);
    hub.notifier.sweep(now + 18 * MIN);
    assert.deepEqual([hub.types('admin'), hub.find('admin', 'printer.hot').params.bed], [['printer.hot'], 60]);
    hub.update({ online: false, status: 'offline', temps: {} }, now + 19 * MIN);
    assert.deepEqual(hub.types('admin'), ['printer.hot']); // no telling
    hub.update({ online: true, status: 'idle' }, now + 25 * MIN);
    assert.deepEqual(hub.types('admin'), ['printer.online']);
    // A failed print is told as such, not as an error too.
    hub.update(printing(5), now + 26 * MIN);
    hub.update({ status: 'error', error: 'Jam' }, now + 27 * MIN);
    hub.notifier.sweep(now + 40 * MIN);
    assert.deepEqual(hub.types('admin'), ['print.finished', 'printer.online']);
  } finally { hub.done(); }
});

test('rolls: running out, too little for the print, slots and Spoolman', () => {
  const roll = { id: 'r', printerId: 'p', slot: 0, material: 'PLA', capacityGrams: 1000, remainingGrams: 50, installedAt: 0 };
  const hub = setup({ rolls: [roll] });
  try {
    const now = Date.now();
    const slots = (ready) => [{ index: 0, ready: true }, { index: 1, ready }, { index: 2, ready: false }];
    hub.update({ slots: slots(true) }, now);
    hub.notifier.checkRolls();
    assert.deepEqual(hub.types('viewer'), ['spool.low']);
    roll.remainingGrams = 0;
    hub.notifier.checkRolls();
    assert.deepEqual([hub.types('operator'), hub.types('viewer')], [['spool.empty'], ['spool.low']]); // one per roll
    roll.stale = true;
    hub.notifier.checkRolls();
    assert.deepEqual(hub.types('operator'), ['spool.empty']);
    Object.assign(roll, { stale: false, remainingGrams: 500 });
    hub.notifier.checkRolls();
    assert.deepEqual(hub.types('operator'), []);

    hub.update({ slots: slots(false) }, now);
    hub.notifier.sweep(now + MIN);
    assert.deepEqual([hub.types('operator'), hub.find('operator', 'slot.empty').params.slot], [['slot.empty'], 2]); // slot 3 never was ready
    hub.update({ slots: slots(true) }, now + 2 * MIN);
    assert.deepEqual(hub.types('operator'), []);

    hub.update(printing(50));
    const job = hub.jobs.openJob('p');
    hub.jobs.setFilamentPlan(job.id, [{ slot: 0, grams: 900 }]);
    hub.notifier.checkRolls();
    assert.equal(hub.find('admin', 'spool.short'), undefined); // half of it is already used
    roll.remainingGrams = 440;
    hub.notifier.checkRolls();
    assert.equal(hub.find('admin', 'spool.short').params.grams, 10);
    Object.assign(roll, { spoolmanId: 7, remainingGrams: 800 }); // Spoolman still has all of it to pay for
    hub.notifier.checkRolls();
    assert.equal(hub.find('admin', 'spool.short').pending, true);
    roll.remainingGrams = 900;
    hub.notifier.checkRolls();
    assert.equal(hub.find('admin', 'spool.short').resolved, true);
    roll.spoolmanArchived = true;
    hub.notifier.checkRolls();
    assert.ok(hub.types('admin').includes('spool.gone'));
    assert.ok(!hub.types('viewer').includes('spool.gone'));
  } finally { hub.done(); }
});

test('requests: the answer, the queue and the print reach their author', () => {
  const hub = setup();
  try {
    const { requests, people } = hub;
    const [admin, operator, member] = people;
    const submit = (title, by = member) => {
      const item = requests.create(by, { title, fileName: `${title}.gcode`, file: Buffer.concat([sliced, Buffer.from(title)]) });
      hub.notifier.requestChanged(item, by.id);
      return item;
    };
    const decide = (item, more) => hub.notifier.requestChanged(requests.decide(item.id, operator, { reason: '', version: 1, ...more }), operator.id);
    const part = submit('part'), other = submit('other', admin);
    assert.deepEqual([hub.types('operator'), hub.types('admin')], [['request.review', 'request.review'], ['request.review']]);
    decide(other, { decision: 'approved', enqueue: true });
    assert.deepEqual([hub.types('admin'), hub.find('admin', 'request.decided').params.position], [['request.decided', 'request.review'], 1]);
    decide(part, { decision: 'approved' });
    assert.deepEqual([hub.types('member'), hub.find('member', 'request.enqueue').pending], [['request.enqueue'], true]);
    hub.notifier.requestChanged(requests.enqueue(part.id, member, { version: 1 }), member.id);
    assert.deepEqual([hub.types('member'), hub.types('admin'), hub.types('operator')], [[], ['queue.added', 'request.decided'], ['queue.added']]);
    const { revision } = requests.queue(admin);
    requests.reorder(operator, { revision, order: [part.id, other.id] });
    hub.notifier.queueChanged(operator.id);
    assert.deepEqual([hub.types('member'), hub.types('admin').includes('queue.moved')], [['queue.next'], true]);

    hub.printed = part.fileSha256;
    hub.update(printing(5));
    const [job] = hub.jobs.list();
    const suggestion = hub.attempts.ofJob(job.id);
    assert.equal(suggestion.certainty, 'suggested');
    assert.equal(hub.find('member', 'request.print'), undefined);
    hub.attempts.link(job, { to: 'request', request: part.id, version: 1, revision: suggestion.revision, reason: 'Operator confirmed the request' }, operator.id);
    hub.notifier.requestAssigned(job);
    assert.equal(hub.find('member', 'request.print').params.outcome, 'printing');
    hub.update({ status: 'completed' });
    assert.equal(hub.find('member', 'request.print').params.outcome, 'completed');
    assert.equal(hub.find('admin', 'request.print'), undefined);
    hub.update({ status: 'idle', job: null });
    hub.update(printing(1)); // the same file again isn't for the request
    assert.equal(hub.find('member', 'request.print').params.outcome, 'completed');

    const third = submit('third');
    decide(third, { decision: 'rejected', reason: 'Too big' });
    assert.equal(hub.find('member', 'request.decided').params.reason, 'Too big');
    const fourth = submit('fourth');
    hub.notifier.requestChanged(requests.cancel(fourth.id, member, 1), member.id);
    assert.ok(hub.types('operator').includes('request.cancelled'));
    assert.equal(hub.types('operator').includes('request.review'), false);
  } finally { hub.done(); }
});

test('costs: shares, payments and installments', () => {
  const hub = setup();
  try {
    const { expenses } = hub, exists = () => true;
    const { expense } = expenses.create({ requestId: 'expense-0000000001', description: 'Nozzle', totalCents: 1000, paidBy: 'viewer', members: [{ id: 'admin', weight: '1' }, { id: 'member', weight: '1' }] }, 'admin', exists);
    hub.notifications.setPrefs('viewer', [{ type: 'cost.shared', bell: true, push: false }]);
    hub.notifier.expenseShared(expense, 'admin');
    assert.deepEqual([hub.types('admin'), hub.find('member', 'cost.shared').params.cents, hub.find('viewer', 'cost.shared').params.cents], [[], 500, null]);
    const back = expenses.record({ requestId: 'reversal-000000001', userId: 'member', kind: 'reversal', description: 'Wrong', originalId: `expense:${expense.id}` }, 'admin', exists);
    hub.notifier.entryRecorded(back.id, 'admin');
    assert.deepEqual([hub.find('member', 'cost.entry').params.kind, hub.find('member', 'cost.entry').params.to], ['reversal', 'viewer']);

    expenses.assets.setOwners({ printer: 'p', revision: 0, owners: [{ id: 'admin', weight: '1' }] }, 'admin', exists);
    const today = new Date().toLocaleDateString('sv-SE');
    const transfer = { action: 'transfer', id: 'transfer-000000001', kind: 'printer', asset: 'p', seller: 'admin', buyer: 'member', quantity: 5000, revision: 1, effective: today, mode: 'installments', cents: 900, count: 3, firstDue: today };
    expenses.transfers.save(transfer, 'admin', exists, () => 'Kobra');
    hub.notifier.ownershipMoved(transfer.id, 'admin');
    hub.notifier.checkInstallments();
    assert.deepEqual([hub.find('member', 'asset.transferred').params.to, hub.find('member', 'cost.installment').params.number], ['member', 1]);
    assert.equal(hub.types('member').filter((type) => type === 'cost.installment').length, 1); // the next is a month away
    hub.notifier.checkInstallments(Date.now() + 24 * 60 * MIN);
    assert.equal(hub.notifications.list('member', 'pending', () => true).items.length, 1); // overdue: the same one
    expenses.transfers.save({ action: 'pay', id: transfer.id, number: 1 }, 'admin', exists);
    hub.notifier.entryRecorded(expenses.transfers.payment(transfer.id, 1), 'admin');
    hub.notifier.checkInstallments();
    assert.equal(hub.find('member', 'cost.installment').resolved, true);
    assert.deepEqual(hub.types('member').filter((type) => type === 'cost.entry').length, 2);
  } finally { hub.done(); }
});

test('disk space is told once, and settled with some room to spare', () => {
  const { notifier, types, done } = setup();
  try {
    const disk = (free, size = 100) => notifier.checkDisk({ free: free * 1e9, size: size * 1e9 });
    disk(150, 2000); // 7.5%, but plenty
    assert.deepEqual(types('admin'), []);
    disk(9);
    disk(11);
    assert.deepEqual([types('admin'), types('operator')], [['storage.low'], []]);
    disk(13);
    assert.deepEqual(types('admin'), []);
  } finally { done(); }
});

test('over the API: accounts, files, printers and settings', async () => {
  const hub = await startHub({ printers: ['one'] });
  try {
    const cookie = hub.admin;
    const inbox = async (who) => (await hub.call('/api/notifications', { cookie: who })).data.items;
    const types = async (who) => (await inbox(who)).map((n) => n.type).sort();
    const login = async () => (await hub.call('/api/auth/login', { body: { username: 'ana', password: 'ana-password-1' } })).cookie;
    const { data: ana } = await hub.call('/api/users', { cookie, body: { username: 'ana', password: 'ana-password-1', role: 'operator' } });
    let hers = await login();
    assert.deepEqual(await types(hers), []); // the first sign-in is no news
    await hub.call('/api/auth/logout', { cookie: hers, body: {} });
    hers = await login();
    await hub.call('/api/auth/logout', { cookie: hers, body: {} });
    hers = await login();
    assert.deepEqual(await types(hers), ['account.login']); // once per device

    const upload = async (path_, who, text) =>
      (await fetch(`${hub.base}${path_}`, { method: 'POST', headers: { Origin: hub.base, Cookie: who }, body: text })).json();
    const file = await upload('/api/library?name=box.gcode', cookie, sliced);
    const share = (users) => hub.call(`/api/library/${file.id}/shares`, { cookie, method: 'PUT', body: { users } });
    await share({ [ana.id]: 'use' });
    await share({ [ana.id]: 'edit' }); // still shared
    assert.deepEqual(await types(hers), ['account.login', 'library.shared']);
    await upload(`/api/library/${file.id}/versions?name=box.gcode&base=1`, cookie, `${sliced}G2\n`);
    assert.deepEqual(await types(hers), ['account.login', 'library.shared', 'library.version']);
    await share({});
    assert.deepEqual(await types(hers), ['account.login']); // no longer hers to see

    await hub.call(`/api/users/${ana.id}`, { cookie, method: 'PATCH', body: { role: 'admin' } });
    const now = await types(hers); // an admin opens every file, so the version is back
    assert.deepEqual(now, ['account.access', 'account.login', 'library.version']);
    await hub.call('/api/printer-setup', { cookie, body: { type: 'mock', name: 'Two' } });
    assert.ok((await types(hers)).includes('printer.changed'));
    assert.deepEqual(await types(cookie), []); // did it all

    const settings = async (body) => (await hub.call('/api/notifications/settings', { cookie: hers, ...(body ? { method: 'PUT', body } : {}) })).data.types;
    const disk = (list) => list.find((p) => p.type === 'storage.low');
    assert.deepEqual(disk(await settings()), { type: 'storage.low', bell: true, push: true, standard: { bell: true, push: true } });
    assert.equal(disk(await settings({ types: [{ type: 'storage.low', bell: false, push: true }] })).bell, false);
    await hub.call(`/api/users/${ana.id}`, { cookie, method: 'PATCH', body: { role: 'member' } });
    const list = (await settings()).map((p) => p.type);
    assert.ok(list.includes('request.decided') && list.includes('account.login'));
    assert.ok(!list.includes('storage.low') && !list.includes('request.review') && !list.includes('spool.low'));
  } finally { await hub.stop(); }
});

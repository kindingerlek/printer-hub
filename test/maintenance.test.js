// RF-07: maintenance plans, records and the hour meter.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const recurrence = require('../lib/recurrence');
const { ExpenseStore } = require('../lib/expenses');
const { Maintenance } = require('../lib/maintenance');
const { startHub } = require('./start-hub');

const PNG = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(20)]);
let n = 0;
const requestId = () => `maintenance-test-${String(++n).padStart(6, '0')}`;
function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'maint-'));
  const store = new ExpenseStore(dir);
  const printed = { p1: 0 };
  const m = new Maintenance(store, dir, (id) => printed[id] || 0);
  const add = (body) => m.create({ title: 'Lubricate', ...body }, { id: 'p1', name: 'One' }, 'a', (id) => ['a', 'b'].includes(id));
  return { dir, store, printed, m, add, done: () => { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); } };
}
const day = (offset) => recurrence.addDays(recurrence.localDay(), offset);

test('the next date follows the calendar or the day it was done', () => {
  const monthly = 'FREQ=MONTHLY';
  assert.equal(recurrence.next(monthly, '2026-01-01', '2026-02-10'), '2026-03-01');
  assert.equal(recurrence.afterCompletion(monthly, '2026-02-10'), '2026-03-10');
  assert.equal(recurrence.afterCompletion(monthly, '2026-01-31'), '2026-02-28');
  assert.equal(recurrence.afterCompletion('FREQ=YEARLY', '2028-02-29'), '2029-02-28');
  assert.equal(recurrence.afterCompletion('FREQ=WEEKLY;BYDAY=SA', '2026-12-21'), '2026-12-26');
  assert.equal(recurrence.afterCompletion('FREQ=DAILY;INTERVAL=10;UNTIL=20270101', '2026-12-25'), null);
  // The rule the form writes for the 31st: the last day there is.
  assert.deepEqual(recurrence.preview('FREQ=MONTHLY;BYMONTHDAY=28,29,30,31;BYSETPOS=-1', 'fixed', '2027-01-31', 3), ['2027-01-31', '2027-02-28', '2027-03-31']);
  assert.equal(recurrence.missed(monthly, '2026-01-01', '2026-01-01', '2026-04-15'), 3);
  assert.equal(recurrence.missed(monthly, '2026-01-01', '2026-05-01', '2026-04-15'), 0);
});

test('unusable rules are refused, and rules that never match end', () => {
  for (const rule of ['', 'FREQ=HOURLY', 'FREQ=DAILY;INTERVAL=0', 'FREQ=DAILY;DTSTART=20260101', 'FREQ=DAILY;FREQ=DAILY', 'nonsense', 'FREQ=MONTHLY;BYDAY=XX', 'FREQ=DAILY\nEXDATE:20260101', null, 5])
    assert.throws(() => recurrence.parse(rule), /Invalid recurrence rule/, String(rule));
  assert.equal(recurrence.parse('rrule:freq=weekly;byday=mo').rule, 'FREQ=WEEKLY;BYDAY=MO');
  assert.equal(recurrence.next('FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30', '2026-01-01', '2026-01-01', true), null);
  assert.equal(recurrence.isDay('2026-02-30'), false);
});

test('a late plan stays one row with its missed cycles, and completing settles them all', () => {
  const { m, add, done } = setup();
  try {
    const plan = add({ rrule: 'FREQ=DAILY;INTERVAL=10', date: day(-35) });
    assert.deepEqual([plan.status, plan.missed, plan.daysLeft], ['overdue', 3, -35]);
    const id = requestId();
    const body = { requestId: id, revision: 1 };
    const { record, created } = m.record(body, { plan: plan.id, actor: 'a' });
    assert.deepEqual([created, record.missed, record.dueDate], [true, 3, day(-35)]);
    assert.deepEqual([m.get(plan.id).dueDate, m.get(plan.id).status], [day(5), 'upcoming']);
    // The same answer again is the same record; someone else's older page isn't.
    assert.equal(m.record(body, { plan: plan.id, actor: 'a' }).created, false);
    assert.throws(() => m.record({ ...body, requestId: requestId() }, { plan: plan.id, actor: 'b' }), { status: 409 });
    assert.equal(m.records({}).length, 1);
  } finally { done(); }
});

test('hours and dates: whichever comes first, counted from the hours when done', () => {
  const { m, add, printed, done } = setup();
  try {
    const plan = add({ rrule: 'FREQ=MONTHLY;INTERVAL=3', date: day(60), hoursEvery: 200 });
    assert.deepEqual([plan.dueHours, plan.status], [200, 'upcoming']);
    printed.p1 = 210 * 3600;
    assert.deepEqual([m.get(plan.id).status, m.get(plan.id).hoursLeft], ['overdue', -10]);
    assert.throws(() => m.record({ requestId: requestId(), revision: 1, hours: 500 }, { plan: plan.id, actor: 'a' }), /hasn’t reached/);
    m.record({ requestId: requestId(), revision: 1, hours: 205 }, { plan: plan.id, actor: 'a' });
    assert.equal(m.get(plan.id).dueHours, 405);
    assert.throws(() => add({}), /Choose a date or/);
  } finally { done(); }
});

test('a plan that does not repeat ends when done, and undoing brings it back', () => {
  const { m, add, done } = setup();
  try {
    const plan = add({ date: day(0) });
    assert.equal(plan.status, 'today');
    assert.throws(() => m.record({ requestId: requestId(), revision: 1 }, { plan: plan.id, status: 'skipped', actor: 'a' }), /reason/);
    const { record } = m.record({ requestId: requestId(), revision: 1 }, { plan: plan.id, actor: 'a' });
    assert.equal(m.get(plan.id).status, 'ended');
    m.void(record.id, 'Wrong printer', 'b');
    assert.deepEqual([m.get(plan.id).status, m.get(plan.id).dueDate], ['today', day(0)]);
    assert.equal(m.getRecord(record.id).voidReason, 'Wrong printer');
    assert.throws(() => m.void(record.id, 'Again', 'b'), { status: 409 });
    // Once the plan changed again, an older record stays as it is.
    const again = m.record({ requestId: requestId(), revision: 3 }, { plan: plan.id, actor: 'a' }).record;
    m.db.prepare('UPDATE maintenance_plans SET revision=revision+1 WHERE id=?').run(plan.id);
    assert.throws(() => m.void(again.id, 'Late', 'a'), /changed after/);
  } finally { done(); }
});

test('editing only the title keeps the schedule; a new date starts it again', () => {
  const { m, add, done } = setup();
  try {
    const plan = add({ rrule: 'FREQ=DAILY;INTERVAL=10', date: day(-15) });
    const same = m.edit(plan.id, { ...plan, title: 'Oil', date: plan.dueDate }, 'a', () => true);
    assert.deepEqual([same.moved, same.plan.missed, same.plan.title], [false, 1, 'Oil']);
    const later = m.edit(plan.id, { ...plan, date: day(4), revision: 2 }, 'a', () => true);
    assert.deepEqual([later.moved, later.plan.dueDate, later.plan.missed], [true, day(4), 0]);
    assert.throws(() => m.edit(plan.id, { ...plan, revision: 1 }, 'a', () => true), { status: 409 });
  } finally { done(); }
});

test('the hour meter adds readings and adjustments, and keeps the hours of deleted prints', () => {
  const { m, printed, done } = setup();
  try {
    printed.p1 = 10 * 3600;
    m.adjustMeter('p1', { kind: 'reading', hours: 850, reason: 'Printer screen' }, 'a');
    m.adjustMeter('p1', { kind: 'adjustment', hours: 2, reason: 'Printed offline' }, 'b');
    assert.equal(m.meter('p1'), 852);
    assert.deepEqual(m.meterLog('p1').map((e) => [e.kind, e.hours, e.totalHours, e.reason, e.actor]), [
      ['adjustment', 2, 852, 'Printed offline', 'b'],
      ['reading', 840, 850, 'Printer screen', 'a'],
    ]);
    m.keepHours({ printerId: 'p1', printSeconds: 10 * 3600, file: 'x.gcode' }, 'a');
    printed.p1 = 0;
    assert.equal(m.meter('p1'), 852);
    assert.throws(() => m.adjustMeter('p1', { kind: 'adjustment', hours: -900, reason: 'x' }, 'a'), /below zero/);
    assert.throws(() => m.adjustMeter('p1', { kind: 'adjustment', hours: 1 }, 'a'), /reason/);
    assert.throws(() => m.adjustMeter('p1', { kind: 'log', hours: 1, reason: 'x' }, 'a'), /Invalid/);
  } finally { done(); }
});

test('each reminder counts once per due point, and several at once make one', () => {
  const { m, add, printed, done } = setup();
  try {
    const at = (offset, time = '09:00') => +new Date(`${day(offset)}T${time}:00`);
    const plan = add({ rrule: 'FREQ=MONTHLY', date: day(10), notifyAt: '09:00' });
    const take = (now) => m.takeReminders(() => true, now).length;
    assert.equal(take(at(3, '08:59')), 0);
    assert.equal(take(at(3)), 1);
    assert.equal(take(at(4)), 0);
    assert.equal(take(at(20)), 1); // on the day and a week late, while the hub was off
    assert.equal(take(at(21)), 0);
    assert.equal(m.takeReminders(() => false, at(40)).length, 0);
    m.record({ requestId: requestId(), revision: 1 }, { plan: plan.id, actor: 'a' });
    assert.equal(take(at(4)), 0);
    add({ hoursEvery: 100, remindHours: [-20, 0] });
    printed.p1 = 79 * 3600;
    assert.equal(take(at(0)), 0);
    printed.p1 = 80 * 3600;
    assert.equal(take(at(0)), 1);
    printed.p1 = 100 * 3600;
    assert.equal(take(at(0)), 1);
  } finally { done(); }
});

test('correcting a record is kept in the audit log and moves its plan while nothing else did', () => {
  const { store, printed, m, add, done } = setup();
  try {
    printed.p1 = 300 * 3600;
    const log = () => store.db.prepare('SELECT action,before,after,actor FROM maintenance_audit ORDER BY seq').all().map((r) => [r.action, JSON.parse(r.before), JSON.parse(r.after), r.actor]);
    const plan = add({ rrule: 'FREQ=DAILY;INTERVAL=10', mode: 'completion', date: day(-3), hoursEvery: 100 });
    const { record } = m.record({ requestId: requestId(), revision: 1 }, { plan: plan.id, actor: 'a' });
    assert.deepEqual([m.get(plan.id).dueDate, m.get(plan.id).dueHours], [day(10), 400]);
    let result = m.editRecord(record.id, { doneOn: day(-2), hours: 250 }, 'b');
    assert.deepEqual([result.moved, m.get(plan.id).dueDate, m.get(plan.id).dueHours], [true, day(8), 350]);
    assert.deepEqual(log(), [['edit', { doneOn: day(0), hours: 300 }, { doneOn: day(-2), hours: 250 }, 'b']]);
    // The same values again change nothing; other fields leave the plan alone.
    const { revision } = m.get(plan.id);
    assert.equal(m.editRecord(record.id, { doneOn: day(-2) }, 'b').moved, false);
    result = m.editRecord(record.id, { title: ' Oil ', notes: 'x', parts: [{ name: 'Oil', quantity: 2, unitCents: 150 }], extraCents: 50 }, 'a');
    assert.deepEqual([result.record.title, result.record.totalCents, m.get(plan.id).revision, log().length], ['Oil', 350, revision, 2]);
    for (const [body, error] of [[{ doneOn: day(1) }, /future/], [{ hours: 301 }, /reached/], [{ hours: null }, /hours/], [{ title: ' ' }, /Title/], [{ parts: 'x' }, /parts/]])
      assert.throws(() => m.editRecord(record.id, body, 'a'), error);
    assert.equal(log().length, 2);
    // It can still be undone after the correction, but not changed any more.
    m.edit(plan.id, { ...m.get(plan.id), date: day(8), notes: 'changed' }, 'a', () => true);
    m.editRecord(record.id, { doneOn: day(-1) }, 'a');
    assert.equal(m.get(plan.id).dueDate, day(8)); // someone changed the plan since
    const single = m.record({ requestId: requestId(), title: 'Fix' }, { printer: { id: 'p1', name: 'One' }, actor: 'a' }).record;
    m.addFile(single.id, 'a.png', PNG, 'a');
    m.removeFile(m.getRecord(single.id).files[0].id, 'b');
    m.void(single.id, 'Wrong', 'b');
    assert.deepEqual(log().slice(-3).map((r) => [r[0], r[3]]), [['file-add', 'a'], ['file-remove', 'b'], ['void', 'b']]);
    assert.throws(() => m.editRecord(single.id, { notes: 'x' }, 'a'), { status: 409 });
    for (const sql of ["UPDATE maintenance_audit SET actor='z'", 'DELETE FROM maintenance_audit']) assert.throws(() => store.db.exec(sql), /only grow/);
  } finally { done(); }
});

test('undoing a corrected record puts its plan back', () => {
  const { m, add, done } = setup();
  try {
    const plan = add({ date: day(-3) }); // once, so it ends
    const { record } = m.record({ requestId: requestId(), revision: 1 }, { plan: plan.id, actor: 'a' });
    m.editRecord(record.id, { doneOn: day(-1) }, 'a');
    assert.equal(m.get(plan.id).status, 'ended');
    m.void(record.id, 'Mistake', 'a');
    assert.deepEqual([m.get(plan.id).status, m.get(plan.id).dueDate], ['overdue', day(-3)]);
  } finally { done(); }
});

test('only the author changes a record without the permission, for two hours', () => {
  const { m, done } = setup();
  try {
    const { record } = m.record({ requestId: requestId(), title: 'Fix' }, { printer: { id: 'p1', name: 'One' }, actor: 'a' });
    const at = record.createdAt, hours = 3600 * 1000;
    assert.deepEqual([m.canChange(record, 'a', false, at + 2 * hours), m.canChange(record, 'a', false, at + 2 * hours + 1)], [true, false]);
    assert.deepEqual([m.canChange(record, 'b', false, at), m.canChange(record, 'b', true, at + 99 * hours)], [false, true]);
    assert.equal(m.canChange({ ...record, voidedAt: at }, 'a', true, at), false);
  } finally { done(); }
});

test('a record and its shared expense are saved together or not at all', () => {
  const { store, m, add, done } = setup();
  try {
    const people = ['a', 'b'].map((id) => ({ id, username: id }));
    const owners = people.map(({ id }) => ({ id, weight: '1' }));
    store.assets.setOwners({ printer: 'p1', revision: 0, owners }, 'a', () => true);
    const share = (paidBy) => ({ id, title, total, printer }) =>
      store.shared.create(
        { requestId: `maintenance-${id}`, kind: 'printer', asset: printer, revision: 1, members: owners, categoryId: 'part', paidBy, description: title, totalCents: total },
        'a', people, [{ id: 'p1', name: 'One' }]
      ).expense.id;
    const plan = add({ rrule: 'FREQ=MONTHLY', date: day(0) });
    const body = { requestId: requestId(), revision: 1, parts: [{ name: 'Nozzle', quantity: 2, unitCents: 2500 }], extraCents: 1001 };
    assert.throws(() => m.record(body, { plan: plan.id, actor: 'a', share: share('stranger') }), /partners/);
    assert.deepEqual([m.records({}).length, m.get(plan.id).revision, store.statement('b').length], [0, 1, 0]);
    const { record } = m.record(body, { plan: plan.id, actor: 'a', share: share('a') });
    m.record(body, { plan: plan.id, actor: 'a', share: share('a') });
    assert.deepEqual([record.totalCents, record.shared, record.reversed], [6001, true, false]);
    const entries = ['a', 'b'].flatMap((id) => store.statement(id).map((e) => ({ ...e, id, entry: e.id })));
    assert.equal(entries.length, 2);
    assert.equal(entries.reduce((sum, e) => sum + e.cents, 0), 6001);
    assert.throws(() => m.void(record.id, 'Mistake', 'a'), /Reverse the shared expense/);
    assert.throws(() => m.editRecord(record.id, { extraCents: 1 }, 'a'), /Reverse the shared expense/);
    assert.equal(m.editRecord(record.id, { notes: 'kept' }, 'a').record.totalCents, 6001);
    // The store still works on its own afterwards.
    assert.equal(store.inside, false);
    assert.throws(() => m.record({ requestId: requestId(), title: 'x' }, { printer: { id: 'p1', name: 'One' }, actor: 'a', share: share('a') }), /Enter the cost/);
  } finally { done(); }
});

test('over the API: printers, costs, attachments and changes follow permissions', async () => {
  const hub = await startHub({ printers: ['one', 'two'] });
  try {
    const cookie = hub.admin;
    const member = async (username, claims, printers = 'all') => {
      const password = `${username}-password-1`;
      const { data } = await hub.call('/api/users', { cookie, body: { username, password, role: 'member', permissions: { claims, printers } } });
      return { id: data.id, cookie: (await hub.call('/api/auth/login', { body: { username, password } })).cookie };
    };
    const view = { 'printers:view': 'all', 'maintenance:view': 'all' };
    const viewer = await member('viewerone', view, ['one']);
    const other = await member('otherone', { 'printers:view': 'all' });
    const one = (await hub.call('/api/maintenance/plans', { cookie, body: { printer: 'one', title: 'Belts', date: day(-1), rrule: 'FREQ=MONTHLY' } })).data;
    const two = (await hub.call('/api/maintenance/plans', { cookie, body: { printer: 'two', title: 'Secret', date: day(-1) } })).data;
    assert.equal(one.status, 'overdue');

    const seen = (await hub.call('/api/maintenance', viewer)).data;
    assert.ok(seen.printers.every((p) => p.owners === undefined)); // only whoever manages
    assert.deepEqual([seen.plans.map((p) => p.title), seen.printers.map((p) => p.id), seen.people], [['Belts'], ['one'], undefined]);
    assert.equal((await hub.call(`/api/maintenance/plans/${two.id}`, viewer)).status, 404);
    assert.equal((await hub.call('/api/maintenance', other)).status, 403);
    for (const [url, body] of [['plans', { printer: 'one', title: 'x', date: day(0) }], [`plans/${one.id}/complete`, { requestId: requestId(), revision: 1 }], ['meter/one', { kind: 'reading', hours: 1, reason: 'x' }]])
      assert.equal((await hub.call(`/api/maintenance/${url}`, { cookie: viewer.cookie, body })).status, 403, url);

    const complete = (id, extra = {}) => hub.call(`/api/maintenance/plans/${id}/complete`, { cookie, body: { requestId: requestId(), revision: 1, extraCents: 500, notes: 'ok', ...extra } });
    const record = (await complete(one.id)).data;
    const hidden = (await complete(two.id)).data;
    assert.equal(record.totalCents, 500);
    const mine = (await hub.call('/api/maintenance/records', viewer)).data.records;
    assert.deepEqual(mine.map((r) => [r.title, r.notes, r.totalCents, r.files]), [['Belts', 'ok', undefined, undefined]]);
    assert.equal((await hub.call(`/api/maintenance/records/${hidden.id}`, viewer)).status, 404);
    assert.deepEqual((await hub.call('/api/maintenance/records?printer=two', viewer)).data.records, []);

    const send = (id, name, data, as = cookie) =>
      fetch(`${hub.base}/api/maintenance/records/${id}/files?name=${encodeURIComponent(name)}`, { method: 'POST', headers: { Origin: hub.base, Cookie: as }, body: data });
    const attached = await (await send(record.id, 'foto é.png', PNG)).json();
    assert.deepEqual([attached.files[0].name, attached.files[0].type], ['foto é.png', 'image/png']);
    assert.equal((await send(record.id, 'page.png', Buffer.from('<html><script>'))).status, 400);
    assert.equal((await send(record.id, 'x.png', PNG, viewer.cookie)).status, 403);
    const file = `/api/maintenance/files/${attached.files[0].id}`;
    const got = await fetch(hub.base + file, { headers: { Cookie: cookie } });
    assert.deepEqual([got.status, got.headers.get('content-type'), Buffer.from(await got.arrayBuffer()).equals(PNG)], [200, 'image/png', true]);
    assert.equal((await hub.call(file, viewer)).status, 404);
    assert.equal((await hub.call('/api/storage', { cookie })).data.maintenance.count, 1);
    assert.equal((await hub.call(file, { cookie, method: 'DELETE' })).status, 200);
    assert.equal((await hub.call(file, { cookie })).status, 404);

    // Records: the author for a while, or whoever holds the permission.
    const manager = await member('managerone', { ...view, 'maintenance:manage': 'all' });
    const editor = await member('editorone', { ...view, 'maintenance:edit': 'all' });
    const patch = (id, who, body) => hub.call(`/api/maintenance/records/${id}`, { cookie: who, method: 'PATCH', body });
    assert.equal((await patch(record.id, viewer.cookie, { notes: 'x' })).status, 403);
    const refused = await patch(record.id, manager.cookie, { notes: 'x' });
    assert.deepEqual([refused.status, /author/.test(refused.data.error)], [403, true]);
    assert.equal((await send(record.id, 'x.png', PNG, manager.cookie)).status, 403);
    assert.equal((await hub.call(`/api/maintenance/records/${record.id}/void`, { cookie: manager.cookie, body: { reason: 'x' } })).status, 403);
    assert.equal((await hub.call(`/api/maintenance/records/${record.id}`, manager)).data.canChange, false);
    const edited = await patch(record.id, editor.cookie, { notes: 'ok' });
    assert.deepEqual([edited.status, edited.data.canChange, edited.data.totalCents], [200, true, 500]);
    assert.equal((await hub.call('/api/maintenance/records', { cookie: editor.cookie, body: { requestId: requestId(), printer: 'one', title: 'x' } })).status, 403);
    const own = (await hub.call('/api/maintenance/records', { cookie: manager.cookie, body: { requestId: requestId(), printer: 'two', title: 'Mine' } })).data;
    const corrected = await patch(own.id, manager.cookie, { title: 'Ours' });
    assert.deepEqual([own.canChange, corrected.status, corrected.data.title], [true, 200, 'Ours']);

    // A viewer who owns a share sees what the printer costs.
    await hub.call(`/api/users/${viewer.id}`, { cookie, method: 'PATCH', body: { partner: true } });
    assert.equal((await hub.call('/api/printer-assets', { cookie, body: { action: 'ownership', printer: 'one', revision: 0, owners: [{ id: viewer.id, weight: '1' }] } })).status, 200);
    assert.equal((await hub.call('/api/maintenance/records', viewer)).data.records[0].totalCents, 500);
    const shared = await hub.call('/api/maintenance/records', { cookie, body: { requestId: requestId(), printer: 'one', title: 'Repair', extraCents: 1234, share: { paidBy: viewer.id, categoryId: 'maintenance' } } });
    assert.deepEqual([shared.status, shared.data.shared], [201, true]);
    assert.equal((await hub.call('/api/expense-history', { cookie })).data.filter((e) => e.total === 1234 && e.asset === 'one').length, 1);
    const preview = await hub.call('/api/maintenance/preview', { cookie, body: { rrule: 'FREQ=WEEKLY', mode: 'fixed', date: '2027-01-04' } });
    assert.deepEqual(preview.data.dates.slice(0, 2), ['2027-01-04', '2027-01-11']);
  } finally { await hub.stop(); }
});

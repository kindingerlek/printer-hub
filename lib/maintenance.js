// Maintenance of each printer: plans (what is due, by date and/or by hours of
// printing), records of what was done, and the printer's hour meter.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const recurrence = require('./recurrence');

const migration = `
BEGIN IMMEDIATE;
CREATE TABLE maintenance_plans(
  id TEXT PRIMARY KEY, revision INTEGER NOT NULL, printer TEXT NOT NULL, printer_name TEXT NOT NULL,
  title TEXT NOT NULL, notes TEXT NOT NULL, rrule TEXT, mode TEXT NOT NULL CHECK(mode IN ('fixed','completion')),
  start_date TEXT, due_date TEXT, hours_every REAL, due_hours REAL,
  notify_at TEXT NOT NULL, remind_days TEXT NOT NULL, remind_hours TEXT NOT NULL, recipients TEXT,
  fired TEXT NOT NULL DEFAULT '[]', created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
  updated_by TEXT NOT NULL, updated_at INTEGER NOT NULL, ended_at INTEGER
);
CREATE TABLE maintenance_records(
  id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, plan TEXT REFERENCES maintenance_plans(id),
  printer TEXT NOT NULL, printer_name TEXT NOT NULL, title TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('done','skipped')), done_on TEXT NOT NULL, hours REAL,
  due_date TEXT, due_hours REAL, missed INTEGER NOT NULL, notes TEXT NOT NULL,
  parts TEXT NOT NULL, extra_cents INTEGER NOT NULL, total_cents INTEGER NOT NULL,
  expense TEXT REFERENCES expenses(id), actor TEXT NOT NULL, created_at INTEGER NOT NULL,
  plan_revision INTEGER, before TEXT, voided_at INTEGER, voided_by TEXT, void_reason TEXT
);
CREATE INDEX maintenance_records_day ON maintenance_records(done_on, created_at);
CREATE INDEX maintenance_records_plan ON maintenance_records(plan, created_at);
CREATE TABLE maintenance_files(
  id TEXT PRIMARY KEY, record TEXT NOT NULL REFERENCES maintenance_records(id), name TEXT NOT NULL,
  type TEXT NOT NULL, size INTEGER NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL
);
CREATE TABLE printer_meter(
  id INTEGER PRIMARY KEY, printer TEXT NOT NULL, kind TEXT NOT NULL CHECK(kind IN ('reading','adjustment','log')),
  seconds INTEGER NOT NULL, total INTEGER NOT NULL, reason TEXT NOT NULL, actor TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX printer_meter_printer ON printer_meter(printer, id);
PRAGMA user_version = 19;
COMMIT;`;

// Changes to records, kept for good. There is no page for it; see RF-07.
const auditMigration = `
BEGIN IMMEDIATE;
CREATE TABLE maintenance_audit(
  seq INTEGER PRIMARY KEY, record TEXT NOT NULL, action TEXT NOT NULL CHECK(action IN ('edit','void','file-add','file-remove')),
  before TEXT, after TEXT, actor TEXT NOT NULL, at INTEGER NOT NULL
);
CREATE INDEX maintenance_audit_record ON maintenance_audit(record, seq);
CREATE TRIGGER maintenance_audit_no_update BEFORE UPDATE ON maintenance_audit BEGIN SELECT RAISE(ABORT, 'The audit log can only grow'); END;
CREATE TRIGGER maintenance_audit_no_delete BEFORE DELETE ON maintenance_audit BEGIN SELECT RAISE(ABORT, 'The audit log can only grow'); END;
PRAGMA user_version = 21;
COMMIT;`;

// How long the author of a record can still correct it without the permission.
const AUTHOR_MS = 2 * 3600 * 1000;
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 10;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const text = (value, max, message, required = false) => {
  if (value == null && !required) return '';
  if (typeof value !== 'string' || value.trim().length > max || (required && !value.trim())) throw fail(message);
  return value.trim();
};
const number = (value, min, max, message) => {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < min || value > max) throw fail(message);
  return Math.round(value * 100) / 100;
};
const optional = (value) => value === undefined || value === null || value === '';

// Reminders as offsets from the due point: negative is before it.
function offsets(value, max, message) {
  if (!Array.isArray(value) || value.length > 10 || value.some((n) => !Number.isInteger(n) || Math.abs(n) > max)) throw fail(message);
  return [...new Set(value)].sort((a, b) => a - b);
}

// What a file really is, whatever its name says.
function fileType(head) {
  if (head.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (head.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'image/jpeg';
  if (head.toString('latin1', 0, 4) === 'RIFF' && head.toString('latin1', 8, 12) === 'WEBP') return 'image/webp';
  if (head.toString('latin1', 0, 5) === '%PDF-') return 'application/pdf';
  return null;
}

class Maintenance {
  // `store` is the expense store: a record and its expense are saved together.
  // `counted` gives the seconds a printer has printed according to the job log.
  constructor(store, dataDir, counted) {
    this.store = store;
    this.db = store.db;
    this.dir = path.join(dataDir, 'maintenance');
    this.counted = counted;
  }

  // ---- Hour meter -----------------------------------------------------------

  meterSeconds(printer) {
    const { sum } = this.db.prepare('SELECT COALESCE(SUM(seconds),0) sum FROM printer_meter WHERE printer=?').get(printer);
    return Math.max(0, Math.round(this.counted(printer)) + sum);
  }
  meter(printer) {
    return Math.round(this.meterSeconds(printer) / 36) / 100;
  }
  meterLog(printer) {
    return this.db
      .prepare('SELECT id,kind,seconds,total,reason,actor,at FROM printer_meter WHERE printer=? ORDER BY id DESC LIMIT 200')
      .all(printer)
      .map(({ seconds, total, ...row }) => ({ ...row, hours: seconds / 3600, totalHours: total / 3600 }));
  }
  adjustMeter(printer, { kind, hours, reason }, actor) {
    if (!['reading', 'adjustment'].includes(kind)) throw fail('Invalid meter entry');
    const seconds = Math.round(number(hours, kind === 'reading' ? 0 : -100000, 100000, 'Invalid number of hours') * 3600);
    const why = text(reason, 300, 'Give a reason for this change', true);
    const current = this.meterSeconds(printer);
    const change = kind === 'reading' ? seconds - current : seconds;
    if (kind === 'adjustment' && !change) throw fail('Invalid number of hours');
    if (current + change < 0) throw fail('The hour meter can’t go below zero');
    this.addMeter(printer, kind, change, current + change, why, actor);
  }
  addMeter(printer, kind, seconds, total, reason, actor) {
    this.db
      .prepare('INSERT INTO printer_meter(printer,kind,seconds,total,reason,actor,at) VALUES (?,?,?,?,?,?,?)')
      .run(printer, kind, seconds, total, reason, actor, Date.now());
  }
  // A print deleted from the log still wore the printer. Call before deleting.
  // One still running is logged again with the time it has so far.
  keepHours(job, actor) {
    const seconds = Math.round(job.printSeconds || 0);
    if (job.manual || job.outcome === 'printing' || !job.printerId || !seconds) return;
    this.addMeter(job.printerId, 'log', seconds, this.meterSeconds(job.printerId), job.file, actor);
  }

  // ---- Plans ------------------------------------------------------------------

  row(id) {
    return this.db.prepare('SELECT * FROM maintenance_plans WHERE id=?').get(id);
  }
  view(row, now = Date.now()) {
    const today = recurrence.localDay(now);
    const hours = this.meter(row.printer);
    const daysLeft = row.due_date ? recurrence.daysBetween(today, row.due_date) : null;
    const hoursLeft = row.due_hours == null ? null : Math.round((row.due_hours - hours) * 100) / 100;
    const overdue = !row.ended_at && ((daysLeft != null && daysLeft < 0) || (hoursLeft != null && hoursLeft <= 0));
    return {
      id: row.id,
      revision: row.revision,
      printer: row.printer,
      printerName: row.printer_name,
      title: row.title,
      notes: row.notes,
      rrule: row.rrule,
      mode: row.mode,
      dueDate: row.due_date,
      hoursEvery: row.hours_every,
      dueHours: row.due_hours,
      notifyAt: row.notify_at,
      remindDays: JSON.parse(row.remind_days),
      remindHours: JSON.parse(row.remind_hours),
      recipients: row.recipients ? JSON.parse(row.recipients) : null,
      status: row.ended_at ? 'ended' : overdue ? 'overdue' : daysLeft === 0 ? 'today' : 'upcoming',
      daysLeft,
      hoursLeft,
      missed: row.rrule && row.due_date && row.mode === 'fixed' ? recurrence.missed(row.rrule, row.start_date, row.due_date, today) : 0,
      createdBy: row.created_by,
      createdAt: row.created_at,
    };
  }
  get(id) {
    const row = this.row(id);
    return row ? this.view(row) : null;
  }
  active() {
    const order = { overdue: 0, today: 1, upcoming: 2 };
    return this.db
      .prepare('SELECT * FROM maintenance_plans WHERE ended_at IS NULL')
      .all()
      .map((row) => this.view(row))
      .sort(
        (a, b) =>
          order[a.status] - order[b.status] ||
          (a.daysLeft ?? Infinity) - (b.daysLeft ?? Infinity) ||
          (a.hoursLeft ?? Infinity) - (b.hoursLeft ?? Infinity) ||
          a.title.localeCompare(b.title)
      );
  }

  // Checks the form; `old` is the stored row when editing.
  read(body, userExists, old = null) {
    const title = text(body.title, 120, 'Title must be 1–120 characters', true);
    const notes = text(body.notes, 4000, 'Notes must be at most 4000 characters');
    const mode = body.mode ?? 'fixed';
    if (!['fixed', 'completion'].includes(mode)) throw fail('Invalid recurrence rule');
    const date = optional(body.date) ? null : body.date;
    if (date !== null && !recurrence.isDay(date)) throw fail('Invalid date');
    let rrule = null;
    if (!optional(body.rrule)) {
      const parsed = recurrence.parse(body.rrule);
      if (mode === 'completion' && parsed.parts.COUNT) throw fail('COUNT only works with a fixed calendar. Use UNTIL instead.');
      if (!date) throw fail('Choose the first date');
      rrule = parsed.rule;
    }
    const hoursEvery = optional(body.hoursEvery) ? null : number(body.hoursEvery, 0.1, 100000, 'Invalid number of hours');
    let dueHours = optional(body.dueHours) ? null : number(body.dueHours, 0, 1000000, 'Invalid number of hours');
    if (dueHours === null && hoursEvery !== null)
      dueHours = Math.round((this.meter(old?.printer ?? body.printer) + hoursEvery) * 100) / 100;
    if (!date && dueHours === null) throw fail('Choose a date or a number of printing hours');
    // Only a change of schedule starts the rule again from the date given.
    const same = old && old.rrule === rrule && old.mode === mode && old.due_date === date;
    const start = same ? old.start_date : date;
    const due = same || !rrule ? date : recurrence.next(rrule, start, start, true);
    if (rrule && !due) throw fail('This rule has no dates');
    const notifyAt = body.notifyAt ?? '09:00';
    if (typeof notifyAt !== 'string' || !/^([01]\d|2[0-3]):[0-5]\d$/.test(notifyAt)) throw fail('Invalid reminder time');
    const remindDays = offsets(body.remindDays ?? [-7, 0, 7], 365, 'Invalid reminders');
    const remindHours = offsets(body.remindHours ?? [-20, 0], 10000, 'Invalid reminders');
    if (remindHours.some((n) => n > 0)) throw fail('Invalid reminders');
    let recipients = null;
    if (body.recipients != null) {
      if (!Array.isArray(body.recipients) || !body.recipients.length || body.recipients.length > 100 || body.recipients.some((id) => !userExists(id)))
        throw fail('Choose who gets the reminders');
      recipients = JSON.stringify([...new Set(body.recipients)]);
    }
    return { title, notes, rrule, mode, start, due, hoursEvery, dueHours, notifyAt, remindDays: JSON.stringify(remindDays), remindHours: JSON.stringify(remindHours), recipients };
  }
  create(body, printer, actor, userExists) {
    const p = this.read({ ...body, printer: printer.id }, userExists);
    const id = crypto.randomUUID(), now = Date.now();
    this.db
      .prepare(
        `INSERT INTO maintenance_plans(id,revision,printer,printer_name,title,notes,rrule,mode,start_date,due_date,hours_every,due_hours,
          notify_at,remind_days,remind_hours,recipients,created_by,created_at,updated_by,updated_at) VALUES (?,1,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(id, printer.id, printer.name, p.title, p.notes, p.rrule, p.mode, p.start, p.due, p.hoursEvery, p.dueHours, p.notifyAt, p.remindDays, p.remindHours, p.recipients, actor, now, actor, now);
    return this.get(id);
  }
  open(id, revision) {
    const row = this.row(id);
    if (!row) throw fail('Unknown maintenance', 404);
    if (row.ended_at || row.revision !== revision) throw fail('This maintenance changed. Refresh before saving.', 409);
    return row;
  }
  // Tells whether the due point or the recipients changed, which makes earlier
  // reminders outdated.
  edit(id, body, actor, userExists) {
    const old = this.open(id, body.revision);
    const p = this.read(body, userExists, old);
    const moved = p.due !== old.due_date || p.dueHours !== old.due_hours || p.recipients !== old.recipients;
    this.db
      .prepare(
        `UPDATE maintenance_plans SET revision=revision+1,title=?,notes=?,rrule=?,mode=?,start_date=?,due_date=?,hours_every=?,due_hours=?,
          notify_at=?,remind_days=?,remind_hours=?,recipients=?,fired=?,updated_by=?,updated_at=? WHERE id=?`
      )
      .run(p.title, p.notes, p.rrule, p.mode, p.start, p.due, p.hoursEvery, p.dueHours, p.notifyAt, p.remindDays, p.remindHours, p.recipients, moved ? '[]' : old.fired, actor, Date.now(), id);
    return { plan: this.get(id), moved };
  }
  archive(id, revision, actor) {
    this.open(id, revision);
    const now = Date.now();
    this.db.prepare('UPDATE maintenance_plans SET revision=revision+1,ended_at=?,updated_by=?,updated_at=? WHERE id=?').run(now, actor, now, id);
    return this.get(id);
  }

  // ---- Records ------------------------------------------------------------------

  costs({ parts = [], extraCents = 0 }) {
    const cents = (n) => Number.isSafeInteger(n) && n >= 0 && n <= 1e9;
    if (!Array.isArray(parts) || parts.length > 50) throw fail('Invalid parts');
    const list = parts.map((p) => {
      if (!p || !Number.isInteger(p.quantity) || p.quantity < 1 || p.quantity > 1000 || !cents(p.unitCents)) throw fail('Invalid parts');
      return { name: text(p.name, 120, 'Invalid parts', true), quantity: p.quantity, unitCents: p.unitCents };
    });
    if (!cents(extraCents)) throw fail('Invalid cost');
    const total = list.reduce((sum, p) => sum + p.quantity * p.unitCents, extraCents);
    if (!Number.isSafeInteger(total)) throw fail('Invalid cost');
    return { parts: list, extraCents, total };
  }

  // Finishes or skips the current due point of a plan, or records work that had
  // no plan. `share` saves the cost as a shared expense and returns its id.
  record(body, { plan = null, printer = null, status = 'done', actor, share = null }) {
    if (typeof body.requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(body.requestId)) throw fail('Invalid request ID');
    const prior = this.db.prepare('SELECT id,actor,plan,status FROM maintenance_records WHERE request_id=?').get(body.requestId);
    if (prior) {
      if (prior.actor !== actor || prior.plan !== plan || prior.status !== status) throw fail('requestId already used', 409);
      return { record: this.getRecord(prior.id), created: false };
    }
    const today = recurrence.localDay();
    const notes = text(body.notes, 4000, 'Notes must be at most 4000 characters');
    if (status === 'skipped' && !notes) throw fail('Give a reason for skipping');
    const doneOn = status === 'skipped' || optional(body.doneOn) ? today : body.doneOn;
    if (!recurrence.isDay(doneOn) || doneOn > today) throw fail('The date can’t be in the future');
    const { parts, extraCents, total } = status === 'skipped' ? this.costs({}) : this.costs(body);
    if (share && !total) throw fail('Enter the cost to share');
    return this.store.atomic(() => {
      const row = plan ? this.open(plan, body.revision) : null;
      const target = row ? { id: row.printer, name: row.printer_name } : printer;
      const current = this.meter(target.id);
      const hours = optional(body.hours) ? current : number(body.hours, 0, 1000000, 'Invalid number of hours');
      if (hours > current) throw fail('The hour meter hasn’t reached that yet');
      const title = row ? row.title : text(body.title, 120, 'Title must be 1–120 characters', true);
      const id = crypto.randomUUID(), now = Date.now();
      const expense = share ? share({ id, title, total, printer: target.id }) : null;
      const missed = row ? this.view(row).missed : 0;
      if (row) this.advance(row, doneOn, hours, actor);
      this.db
        .prepare(
          `INSERT INTO maintenance_records(id,request_id,plan,printer,printer_name,title,status,done_on,hours,due_date,due_hours,missed,notes,
            parts,extra_cents,total_cents,expense,actor,created_at,plan_revision,before) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
        )
        .run(id, body.requestId, plan, target.id, target.name, title, status, doneOn, hours, row?.due_date ?? null, row?.due_hours ?? null, missed, notes,
          JSON.stringify(parts), extraCents, total, expense, actor, now, row ? row.revision + 1 : null,
          row ? JSON.stringify({ start: row.start_date, due: row.due_date, hours: row.due_hours }) : null);
      return { record: this.getRecord(id), created: true };
    });
  }
  // Moves a plan to its next due point, or ends it when there is none.
  advance(row, doneOn, hours, actor) {
    let due = null, start = row.start_date;
    if (row.rrule && row.due_date) {
      if (row.mode === 'fixed') due = recurrence.next(row.rrule, row.start_date, doneOn > row.due_date ? doneOn : row.due_date);
      else {
        due = recurrence.afterCompletion(row.rrule, doneOn);
        start = due;
      }
    }
    const dueHours = row.hours_every == null ? null : Math.round((hours + row.hours_every) * 100) / 100;
    const now = Date.now();
    this.db
      .prepare('UPDATE maintenance_plans SET revision=revision+1,start_date=?,due_date=?,due_hours=?,fired=?,ended_at=?,updated_by=?,updated_at=? WHERE id=?')
      .run(start, due, dueHours, '[]', due === null && dueHours === null ? now : null, actor, now, row.id);
  }

  recordView(row) {
    const reversed = !!row.expense && !this.db
      .prepare(
        `SELECT 1 FROM expense_shares s WHERE s.expense_id=? AND s.cents>0 AND NOT EXISTS(
          SELECT 1 FROM financial_entries f WHERE f.kind='reversal' AND f.original_id='expense:'||s.expense_id||':'||s.user_id) LIMIT 1`
      )
      .get(row.expense);
    return {
      id: row.id, plan: row.plan, printer: row.printer, printerName: row.printer_name, title: row.title, status: row.status,
      doneOn: row.done_on, hours: row.hours, dueDate: row.due_date, dueHours: row.due_hours, missed: row.missed, notes: row.notes,
      parts: JSON.parse(row.parts), extraCents: row.extra_cents, totalCents: row.total_cents,
      shared: !!row.expense, reversed, actor: row.actor, createdAt: row.created_at,
      voidedAt: row.voided_at, voidedBy: row.voided_by, voidReason: row.void_reason,
      files: this.db.prepare('SELECT id,name,type,size FROM maintenance_files WHERE record=? ORDER BY created_at,id').all(row.id).map((f) => ({ ...f })),
    };
  }
  getRecord(id) {
    const row = this.db.prepare('SELECT * FROM maintenance_records WHERE id=?').get(id);
    return row ? this.recordView(row) : null;
  }
  // `printers`: ids to include, or null for every one (also removed printers).
  records({ printers = null, plan = null, offset = 0, limit = 50 }) {
    return this.db
      .prepare(
        `SELECT * FROM maintenance_records WHERE (? IS NULL OR printer IN (SELECT value FROM json_each(?))) AND (? IS NULL OR plan=?)
         ORDER BY done_on DESC, created_at DESC, id LIMIT ? OFFSET ?`
      )
      .all(printers && 1, JSON.stringify(printers || []), plan, plan, limit, offset)
      .map((row) => this.recordView(row));
  }
  // Whether someone may change a record: with the permission to edit them
  // (`allowed`), or its author for a while after recording it.
  canChange(record, actor, allowed, now = Date.now()) {
    return !record.voidedAt && (allowed || (record.actor === actor && now - record.createdAt <= AUTHOR_MS));
  }
  // Every change to a record is kept, with who made it. Runs inside `atomic`.
  audit(record, action, before, after, actor) {
    this.db
      .prepare('INSERT INTO maintenance_audit(record,action,before,after,actor,at) VALUES (?,?,?,?,?,?)')
      .run(record, action, before && JSON.stringify(before), after && JSON.stringify(after), actor, Date.now());
  }
  // Corrects some fields of a record. Tells whether its plan is due at another
  // time because of that, which only happens while nothing else changed the plan.
  editRecord(id, body, actor) {
    return this.store.atomic(() => {
      const row = this.db.prepare('SELECT * FROM maintenance_records WHERE id=?').get(id);
      if (!row) throw fail('Unknown maintenance', 404);
      if (row.voided_at) throw fail('This record was undone, so it can’t be changed', 409);
      const old = this.recordView(row), next = {};
      const has = (key) => body?.[key] !== undefined;
      if (has('title')) next.title = text(body.title, 120, 'Title must be 1–120 characters', true);
      if (has('notes')) {
        next.notes = text(body.notes, 4000, 'Notes must be at most 4000 characters');
        if (row.status === 'skipped' && !next.notes) throw fail('Give a reason for skipping');
      }
      if (has('doneOn')) {
        if (!recurrence.isDay(body.doneOn) || body.doneOn > recurrence.localDay()) throw fail('The date can’t be in the future');
        next.doneOn = body.doneOn;
      }
      if (has('hours')) {
        next.hours = number(body.hours, 0, 1000000, 'Invalid number of hours');
        if (next.hours > this.meter(row.printer)) throw fail('The hour meter hasn’t reached that yet');
      }
      if (has('parts') || has('extraCents')) {
        if (row.status === 'skipped') throw fail('Invalid cost');
        const { parts, extraCents, total } = this.costs({ parts: old.parts, extraCents: old.extraCents, ...body });
        if (total !== old.totalCents && old.shared && !old.reversed) throw fail('Reverse the shared expense in the statement first', 409);
        Object.assign(next, { parts, extraCents, totalCents: total });
      }
      const keys = Object.keys(next).filter((key) => JSON.stringify(next[key]) !== JSON.stringify(old[key]));
      if (!keys.length) return { record: old, moved: false };
      const pick = (from) => Object.fromEntries(keys.map((key) => [key, from[key]]));
      this.audit(id, 'edit', pick(old), pick(next), actor);
      const all = { ...old, ...next };
      this.db
        .prepare('UPDATE maintenance_records SET title=?,notes=?,done_on=?,hours=?,parts=?,extra_cents=?,total_cents=? WHERE id=?')
        .run(all.title, all.notes, all.doneOn, all.hours, JSON.stringify(all.parts), all.extraCents, all.totalCents, id);
      const plan = row.plan && this.row(row.plan);
      let moved = false;
      if (plan && plan.revision === row.plan_revision && (keys.includes('doneOn') || keys.includes('hours'))) {
        const before = JSON.parse(row.before);
        this.advance({ ...plan, start_date: before.start, due_date: before.due, due_hours: before.hours }, all.doneOn, all.hours, actor);
        const now = this.row(row.plan);
        moved = now.due_date !== plan.due_date || now.due_hours !== plan.due_hours;
        if (!moved) this.db.prepare('UPDATE maintenance_plans SET fired=? WHERE id=?').run(plan.fired, plan.id);
        this.db.prepare('UPDATE maintenance_records SET plan_revision=? WHERE id=?').run(now.revision, id);
      }
      return { record: this.getRecord(id), moved };
    });
  }
  // Undoes a record made by mistake; it stays in the history, marked.
  void(id, reason, actor) {
    const why = text(reason, 300, 'Give a reason for this change', true);
    return this.store.atomic(() => {
      const row = this.db.prepare('SELECT * FROM maintenance_records WHERE id=?').get(id);
      if (!row) throw fail('Unknown maintenance', 404);
      if (row.voided_at) throw fail('This record was already undone', 409);
      if (row.expense && !this.recordView(row).reversed) throw fail('Reverse the shared expense in the statement first', 409);
      const now = Date.now();
      if (row.plan) {
        if (this.row(row.plan).revision !== row.plan_revision) throw fail('The plan changed after this record, so it can’t be undone', 409);
        const before = JSON.parse(row.before);
        this.db
          .prepare(`UPDATE maintenance_plans SET revision=revision+1,start_date=?,due_date=?,due_hours=?,fired='[]',ended_at=NULL,updated_by=?,updated_at=? WHERE id=?`)
          .run(before.start, before.due, before.hours, actor, now, row.plan);
      }
      this.db.prepare('UPDATE maintenance_records SET voided_at=?,voided_by=?,void_reason=? WHERE id=?').run(now, actor, why, id);
      this.audit(id, 'void', null, { reason: why }, actor);
      return this.getRecord(id);
    });
  }

  // ---- Attachments ----------------------------------------------------------------

  file(id) {
    const row = this.db.prepare('SELECT * FROM maintenance_files WHERE id=?').get(id);
    return row ? { ...row, path: path.join(this.dir, row.id) } : null;
  }
  addFile(record, name, data, actor) {
    const label = text(name, 200, 'Invalid file name', true);
    if (/[\/\\\x00-\x1f]/.test(label)) throw fail('Invalid file name');
    const type = fileType(data);
    if (!type) throw fail('Attach a PNG, JPEG, WebP or PDF file');
    if (data.length > MAX_FILE_BYTES) throw fail('Attachments can be up to 10 MB', 413);
    const { n } = this.db.prepare('SELECT COUNT(*) n FROM maintenance_files WHERE record=?').get(record);
    if (n >= MAX_FILES) throw fail('A record can have up to 10 attachments');
    const id = crypto.randomUUID(), file = path.join(this.dir, id);
    fs.mkdirSync(this.dir, { recursive: true });
    fs.writeFileSync(file, data);
    try {
      this.store.atomic(() => {
        this.db.prepare('INSERT INTO maintenance_files VALUES (?,?,?,?,?,?,?)').run(id, record, label, type, data.length, actor, Date.now());
        this.audit(record, 'file-add', null, { id, name: label, type, size: data.length }, actor);
      });
    } catch (err) {
      fs.rmSync(file, { force: true });
      throw err;
    }
    return this.getRecord(record);
  }
  removeFile(id, actor) {
    this.store.atomic(() => {
      const { record, name, type, size } = this.file(id);
      this.db.prepare('DELETE FROM maintenance_files WHERE id=?').run(id);
      this.audit(record, 'file-remove', { id, name, type, size }, null, actor);
    });
    fs.rmSync(path.join(this.dir, id), { force: true });
  }
  fileCount() {
    return this.db.prepare('SELECT COUNT(*) n FROM maintenance_files').get().n;
  }

  // ---- Reminders --------------------------------------------------------------------

  // Plans with a reminder that came due since the last check. Each reminder
  // counts once per due point; several at once make a single notice.
  takeReminders(exists, now = Date.now()) {
    const due = [];
    for (const row of this.db.prepare('SELECT * FROM maintenance_plans WHERE ended_at IS NULL').all()) {
      if (!exists(row.printer)) continue;
      const reached = [];
      if (row.due_date)
        for (const n of JSON.parse(row.remind_days))
          if (now >= +new Date(`${recurrence.addDays(row.due_date, n)}T${row.notify_at}:00`)) reached.push(`d${n}`);
      if (row.due_hours != null) {
        const hours = this.meter(row.printer);
        for (const n of JSON.parse(row.remind_hours)) if (hours >= row.due_hours + n) reached.push(`h${n}`);
      }
      const fired = JSON.parse(row.fired);
      if (!reached.some((id) => !fired.includes(id))) continue;
      const all = [...new Set([...fired, ...reached])];
      this.db.prepare('UPDATE maintenance_plans SET fired=? WHERE id=?').run(JSON.stringify(all), row.id);
      due.push({ plan: this.view(row, now), stage: `${row.due_date}|${row.due_hours}|${all.join()}` });
    }
    return due;
  }
}

module.exports = { Maintenance, migration, auditMigration, MAX_FILE_BYTES };

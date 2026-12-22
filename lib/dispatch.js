// Starting a print, one at a time per printer. The reservation is saved before
// the printer hears anything, so two people, a double click or a restart can't
// start twice, and each start says who asked for it, with which file and rolls.
const crypto = require('node:crypto');
const path = require('node:path');
const { linkDispatched } = require('./attempts');
const { safeName } = require('./library');

const MIN = 60 * 1000;
const BUSY = ['preparing', 'heating', 'printing', 'pausing', 'paused', 'cancelling'];
const DONE = ['idle', 'completed', 'error'];
const LIMITS = {
  unseen: 2 * MIN, // an accepted start shows on the printer well before this
  after: 30 * MIN, // checks and leveling come before the print itself
};
// Failures that happen before a connection exists, so nothing was sent.
const NO_CONNECTION = ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'EHOSTDOWN', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT'];

const conflict = (message) => Object.assign(new Error(message), { status: 409 });
const CHANGED = 'The request changed or left the queue. Refresh and try again.';

// Whether an error from a driver proves the print didn't start. Anything else,
// like a timeout or a dropped connection, leaves it open.
const surelyNotStarted = (err) => !!err?.notStarted || NO_CONNECTION.includes(err?.code) || NO_CONNECTION.includes(err?.cause?.code);

// Printers report the file with or without its folder.
const sameFile = (a, b) => !!a && !!b && path.basename(a) === path.basename(b);

// The filaments a G-code file uses, from its slicer comments.
function fileColors(data, grams) {
  const text = Buffer.concat([data.subarray(0, 262144), Buffer.from('\n'), data.subarray(-262144)]).toString('latin1');
  const list = (key, separator) => (new RegExp(`^;\\s*${key}\\s*=\\s*(.+)`, 'im').exec(text)?.[1] || '').split(separator).map((v) => v.trim()).filter(Boolean);
  const materials = list('filament_type', /[;,]/), colors = list('filament_colour', ';'), weights = list('filament used \\[g\\]', /[;,]/).map(Number);
  const known = weights.length === materials.length && weights.every(Number.isFinite);
  return materials
    .map((material, index) => ({ index, material, color: colors[index] || null, grams: materials.length === 1 ? grams || 0 : known ? weights[index] : 0 }))
    .filter((c) => materials.length === 1 || !known || c.grams > 0);
}

const COLUMNS = `id, printer_id AS printerId, actor_id AS actorId, created_at AS createdAt, sent_at AS sentAt, closed_at AS closedAt,
  file_name AS fileName, file_sha256 AS fileSha256, request_id AS requestId, request_version AS requestVersion,
  plan, state, result, job_id AS jobId, resolved_by AS resolvedBy`;
const read = (row) => (row ? { ...row, plan: JSON.parse(row.plan) } : null);

class Dispatch {
  // `dequeued(reservation)` is called once a start has taken its request off the queue.
  constructor(db, requests, { dequeued = () => {} } = {}) {
    Object.assign(this, { db, requests, dequeued });
    this.running = new Set(); // reservations whose start is still under way here
    this.uploads = new Map(); // printer -> files being sent to it
    this.busy = new Set(); // accepted starts already seen on the printer
    this.recover();
  }

  step(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  get(id) { return read(this.db.prepare(`SELECT ${COLUMNS} FROM print_dispatches WHERE id = ?`).get(id)); }
  active(printerId) { return read(this.db.prepare(`SELECT ${COLUMNS} FROM print_dispatches WHERE printer_id = ? AND closed_at IS NULL`).get(printerId)); }
  // The start holding a request, if any. While there is one it can't be withdrawn.
  activeForRequest(id) { return read(this.db.prepare(`SELECT ${COLUMNS} FROM print_dispatches WHERE request_id = ? AND closed_at IS NULL`).get(id)); }
  ofJob(jobId) { return read(this.db.prepare(`SELECT ${COLUMNS} FROM print_dispatches WHERE job_id = ?`).get(jobId)); }
  // Starts sent to a printer between two moments, latest first.
  inWindow(printerId, from, to) {
    return this.db.prepare(`SELECT ${COLUMNS} FROM print_dispatches WHERE printer_id = ? AND COALESCE(sent_at, created_at) BETWEEN ? AND ?
      ORDER BY COALESCE(sent_at, created_at) DESC, rowid DESC`).all(printerId, from, to).map(read);
  }
  events(id) {
    return this.db.prepare('SELECT at, actor_id AS actorId, state, detail FROM print_dispatch_events WHERE dispatch_id = ? ORDER BY seq').all(id).map((row) => ({ ...row }));
  }

  // Changes a reservation and records it, inside a transaction.
  change(id, state, { actor = null, detail = null, close = false, ...more } = {}) {
    const now = Date.now();
    if (close) this.busy.delete(id);
    const values = { state, result: detail, ...(close ? { closed_at: now } : {}), ...more };
    this.db.prepare(`UPDATE print_dispatches SET ${Object.keys(values).map((key) => `${key} = ?`).join(', ')} WHERE id = ?`).run(...Object.values(values), id);
    this.db.prepare('INSERT INTO print_dispatch_events (dispatch_id, at, actor_id, state, detail) VALUES (?, ?, ?, ?, ?)').run(id, now, actor, state, detail);
  }

  // Starts cut short by a restart: there's no telling what the printer got.
  recover() {
    this.step(() => {
      for (const { id } of this.db.prepare("SELECT id FROM print_dispatches WHERE closed_at IS NULL AND state IN ('reserved', 'sending')").all())
        this.change(id, 'uncertain', { detail: 'The hub restarted during the start' });
    });
  }

  // ---- The approved file ---------------------------------------------------------

  // A queued request's own copy of its file, checked against the approved hash.
  approved(id, version) {
    const item = this.requests.get(id);
    if (!item || item.status !== 'approved' || !item.queued || item.version !== version) throw conflict(CHANGED);
    const data = Buffer.from(this.requests.file(id));
    if (crypto.createHash('sha256').update(data).digest('hex') !== item.fileSha256)
      throw conflict('The stored file doesn’t match the approved version, so it can’t be printed.');
    const name = safeName(item.fileName);
    return { id, version, name, sha256: item.fileSha256, data, known: { name, printerModel: item.printerModel, material: item.material, grams: item.grams, colors: fileColors(data, item.grams) } };
  }

  // Sends a file to a printer's storage. Not while a start is under way, as it
  // could replace the file about to print.
  async uploading(printerId, work) {
    const active = this.active(printerId);
    if (active && active.state !== 'started') throw this.taken(active);
    this.uploads.set(printerId, (this.uploads.get(printerId) || 0) + 1);
    try {
      return await work();
    } finally {
      this.uploads.set(printerId, this.uploads.get(printerId) - 1);
    }
  }

  // ---- Starting ---------------------------------------------------------------------

  taken(active) {
    return conflict(active?.state === 'uncertain'
      ? 'The last start on this printer wasn’t confirmed. Check the printer first.'
      : 'Another print is being started on this printer.');
  }
  reserve({ printerId, actorId, fileName, sha256 = null, request = null }) {
    if (this.uploads.get(printerId)) throw conflict('A file is being sent to this printer. Try again when it finishes.');
    const id = crypto.randomUUID();
    this.step(() => {
      // The unique indexes hold this too; asking first gives a clear answer.
      const active = this.active(printerId);
      if (active) throw this.taken(active);
      if (request && this.activeForRequest(request.id)) throw conflict('This request is already being started on a printer.');
      this.db.prepare(`INSERT INTO print_dispatches (id, printer_id, actor_id, created_at, file_name, file_sha256, request_id, request_version, state)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'reserved')`).run(id, printerId, actorId, Date.now(), fileName, sha256, request?.id ?? null, request?.version ?? null);
      this.change(id, 'reserved', { actor: actorId });
    });
    return this.get(id);
  }
  // `prepare` checks everything again and resolves with the plan by color;
  // `send` makes the one call that starts the print. Never tried twice.
  async start(details, { prepare, send }) {
    const { id } = this.reserve(details);
    this.running.add(id);
    let sent = false;
    try {
      const plan = await prepare();
      this.step(() => {
        const { request, sha256 } = details;
        if (request) {
          const item = this.requests.get(request.id);
          if (!item?.queued || item.status !== 'approved' || item.version !== request.version || item.fileSha256 !== sha256) throw conflict(CHANGED);
        }
        this.change(id, 'sending', { plan: JSON.stringify(plan), sent_at: Date.now() });
      });
      sent = true;
      await send();
      this.confirm(id);
    } catch (err) {
      // The printer may have shown the print before its answer got lost.
      if (this.get(id).state === 'started') return this.get(id);
      const detail = String(err.message || err).slice(0, 500);
      if (sent && !surelyNotStarted(err)) {
        this.step(() => this.change(id, 'uncertain', { detail }));
        console.error(`Start of ${details.fileName} not confirmed: ${detail}`);
        throw Object.assign(new Error('The printer didn’t confirm the start. Check the printer before trying again.'), { status: 504 });
      }
      this.step(() => this.change(id, 'failed', { detail, close: true }));
      throw err;
    } finally {
      this.running.delete(id);
    }
    return this.get(id);
  }

  // The print is known to have started: its request leaves the queue in the same
  // step. The printer stays taken until its job shows up, unless `close`.
  confirm(id, { job = null, actor = null, detail = null, close = false } = {}) {
    const before = this.get(id);
    if (before.state === 'started' && !job && !close) return;
    const left = this.step(() => {
      this.change(id, 'started', {
        actor, detail, close: (close || !!job) && !before.closedAt,
        ...(job ? { job_id: job.id } : {}), ...(actor ? { resolved_by: actor } : {}),
      });
      if (!before.requestId) return false;
      if (job) linkDispatched(this.db, job, before);
      // Queued again since then: that's another print.
      if (before.state === 'started') return false;
      if (this.requests.get(before.requestId)?.version !== before.requestVersion) return false;
      return this.requests.leave(before.requestId, before.requestVersion, before.actorId, 'printing');
    });
    if (left) this.dequeued(before);
  }

  // ---- What the printer shows ---------------------------------------------------------

  // The start still waiting for its job that could be this one.
  waiting(printerId, file, startedAt) {
    const row = read(this.db.prepare(`SELECT ${COLUMNS} FROM print_dispatches WHERE printer_id = ? AND state NOT IN ('reserved', 'failed')
      ORDER BY COALESCE(sent_at, created_at) DESC, rowid DESC LIMIT 1`).get(printerId));
    if (!row || row.jobId || row.state === 'released' || !sameFile(row.fileName, file)) return null;
    // The printer was idle when this was sent, so a print seen now can't be older.
    const elapsed = startedAt - (row.sentAt ?? row.createdAt);
    // Printers report elapsed time in whole seconds.
    return elapsed >= -1000 && elapsed <= LIMITS.after ? row : null;
  }
  // Ties a job to the start it came from. Each has at most one of the other.
  attachJob(id, job) { this.confirm(id, { job }); return this.get(id); }
  // A job was opened. Returns the start it came from, if it was started here.
  opened(job) {
    const row = this.waiting(job.printerId, job.file, job.startedAt);
    return row && this.attachJob(row.id, job);
  }
  // Every printer update, after the job log has seen it.
  observe(state, job = null, now = Date.now()) {
    if (!state.online) return;
    const row = this.active(state.id);
    if (!row || row.state === 'reserved') return;
    if (BUSY.includes(state.status)) {
      this.busy.add(row.id);
      if (row.state === 'started') {
        // From here on the printer's own state keeps others out.
        if (job) this.confirm(row.id, { close: true });
      } else if (this.waiting(state.id, state.job?.file, now)?.id === row.id) this.confirm(row.id, { detail: 'Seen on the printer' });
    } else if (
      row.state === 'started' && !this.running.has(row.id) && DONE.includes(state.status) &&
      (this.busy.has(row.id) || now - row.sentAt > LIMITS.unseen)
    ) {
      // Accepted, but it stopped before printing anything.
      this.step(() => this.change(row.id, 'released', { detail: 'The printer went back to idle before printing', close: true }));
    }
  }

  // Someone looked at the printer and says whether the print started.
  resolve(id, printerId, actorId, started) {
    if (typeof started !== 'boolean') throw new Error('Say whether the print started');
    const row = this.active(printerId);
    if (!row || row.id !== id || row.state !== 'uncertain') throw conflict('This start was already settled.');
    if (started) this.confirm(id, { actor: actorId, detail: 'Confirmed at the printer', close: true });
    else this.step(() => this.change(id, 'released', { actor: actorId, resolved_by: actorId, detail: 'Checked at the printer: it didn’t start', close: true }));
    return this.get(id);
  }
  printerRemoved(printerId) {
    const row = this.active(printerId);
    if (row && !this.running.has(row.id)) this.step(() => this.change(row.id, 'released', { detail: 'The printer was removed', close: true }));
  }
}

// Never lowers a database that is already further on.
const migration = (version) => `
  BEGIN IMMEDIATE;
  CREATE TABLE print_dispatches (
    id TEXT PRIMARY KEY, printer_id TEXT NOT NULL, actor_id TEXT NOT NULL,
    created_at INTEGER NOT NULL, sent_at INTEGER, closed_at INTEGER,
    file_name TEXT NOT NULL, file_sha256 TEXT, request_id TEXT, request_version INTEGER,
    plan TEXT NOT NULL DEFAULT '[]',
    state TEXT NOT NULL CHECK(state IN ('reserved', 'sending', 'started', 'failed', 'uncertain', 'released')),
    result TEXT, job_id TEXT, resolved_by TEXT
  );
  CREATE UNIQUE INDEX print_dispatches_active ON print_dispatches(printer_id) WHERE closed_at IS NULL;
  CREATE UNIQUE INDEX print_dispatches_request ON print_dispatches(request_id) WHERE closed_at IS NULL AND request_id IS NOT NULL;
  CREATE UNIQUE INDEX print_dispatches_job ON print_dispatches(job_id) WHERE job_id IS NOT NULL;
  CREATE INDEX print_dispatches_printer ON print_dispatches(printer_id, created_at);
  CREATE TABLE print_dispatch_events (
    seq INTEGER PRIMARY KEY, dispatch_id TEXT NOT NULL REFERENCES print_dispatches(id),
    at INTEGER NOT NULL, actor_id TEXT, state TEXT NOT NULL, detail TEXT
  );
  CREATE INDEX print_dispatch_events_dispatch ON print_dispatch_events(dispatch_id, seq);
  PRAGMA user_version = ${version};
  COMMIT;`;

module.exports = { Dispatch, migration, surelyNotStarted, fileColors, LIMITS };

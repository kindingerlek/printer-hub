const crypto = require('node:crypto');
const { sniff, embeddedThumbnail, zipPreview } = require('./library');
const { can } = require('./permissions');

// The file never enters the shared library or an SSE event. Requests and their
// current file are changed together in SQLite, so approval names one version.
class PrintRequests {
  // `dispatching(id)` says whether a request is being sent to a printer right now.
  constructor(db, ownerName = () => null, { dispatching = () => false } = {}) {
    Object.assign(this, { db, ownerName, dispatching });
    this.metadata = new Map(); // SHA-256 -> what the G-code says about itself
  }
  get(id) {
    const row = this.db.prepare(`SELECT id, owner_id AS ownerId, title, notes, status,
      file_name AS fileName, file_sha256 AS fileSha256, version, created_at AS createdAt,
      updated_at AS updatedAt, decided_by AS decidedBy, decided_at AS decidedAt,
      decision_reason AS decisionReason, EXISTS(SELECT 1 FROM request_queue WHERE request_id = print_requests.id) AS queued,
      (SELECT library_version FROM request_versions v WHERE v.request_id = print_requests.id AND v.version = print_requests.version) AS libraryVersion,
      (SELECT outcome FROM print_attempts a WHERE a.request_id = print_requests.id AND a.version = print_requests.version
        AND a.certainty = 'confirmed' AND a.removed_at IS NULL
        ORDER BY outcome = 'completed' DESC, outcome = 'printing' DESC, started_at DESC LIMIT 1) AS printOutcome
      FROM print_requests WHERE id = ?`).get(id);
    if (!row) return null;
    if (/\.(gcode|gx)$/i.test(row.fileName)) {
      Object.assign(row, this.printInfo(id, row.fileSha256));
    }
    return { ...row, ownerName: this.ownerName(row.ownerId), queued: !!row.queued };
  }
  // Reading it takes the whole file out of the database, so it's kept by content.
  printInfo(id, sha256) {
    let info = this.metadata.get(sha256);
    if (!info) {
      const file = this.db.prepare('SELECT substr(file_data, 1, 262144) AS head, substr(file_data, -262144) AS tail FROM print_requests WHERE id = ?').get(id);
      const text = Buffer.concat([Buffer.from(file.head), Buffer.from('\n'), Buffer.from(file.tail)]);
      info = { ...sniff(text), filament: filamentNames(text.toString('latin1')) };
      if (this.metadata.size >= 1000) this.metadata.delete(this.metadata.keys().next().value);
      this.metadata.set(sha256, info);
    }
    return info;
  }
  // `mine` leaves out other people's, also for those who may see them.
  list(actor, { mine = false } = {}) {
    const rows = mine || !can(actor, 'requests:view', 'all')
      ? this.db.prepare('SELECT id FROM print_requests WHERE owner_id = ? ORDER BY created_at DESC, id DESC').all(actor.id)
      : this.db.prepare('SELECT id FROM print_requests ORDER BY created_at DESC, id DESC').all();
    return rows.map(({ id }) => this.get(id));
  }
  create(actor, { title, notes = '', fileName, file, source = null }) {
    if (!can(actor, 'print:submit')) throw Object.assign(new Error('Your account cannot submit requests'), { status: 403 });
    if (typeof title !== 'string' || !title.trim() || title.trim().length > 120) throw new Error('Title must be 1–120 characters');
    if (typeof notes !== 'string' || notes.length > 4000) throw new Error('Notes must be at most 4000 characters');
    if (typeof fileName !== 'string' || !fileName.trim() || fileName.length > 200 || /[\/\\\x00-\x1f]/.test(fileName)) throw new Error('Invalid file name');
    if (!Buffer.isBuffer(file) || file.length === 0) throw new Error('File must not be empty');
    const id = crypto.randomUUID(), now = Date.now();
    const hash = crypto.createHash('sha256').update(file).digest('hex');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`INSERT INTO print_requests (id, owner_id, title, notes, status, file_name, file_sha256, file_data, version, created_at, updated_at)
        VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, 1, ?, ?)`).run(id, actor.id, title.trim(), notes, fileName.trim(), hash, file, now, now);
      this.db.prepare('INSERT INTO request_versions (request_id, version, file_name, file_sha256, file_data, submitted_by, submitted_at, library_id, library_version) VALUES (?, 1, ?, ?, ?, ?, ?, ?, ?)').run(id, fileName.trim(), hash, file, actor.id, now, source?.id ?? null, source?.version ?? null);
      this.db.exec('COMMIT');
      return this.get(id);
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  // `saveCost(actor, now)` keeps the cost forecast in the same transaction.
  decide(id, actor, { decision, reason, version, enqueue = false }, saveCost = () => {}) {
    if (!can(actor, 'print:review')) throw Object.assign(new Error('You don’t have permission to review requests'), { status: 403 });
    if (!['approved', 'rejected'].includes(decision)) throw new Error('Invalid decision');
    if (typeof reason !== 'string' || reason.length > 1000 || (decision === 'rejected' && !reason.trim())) throw new Error('Rejection requires a reason');
    if (!Number.isSafeInteger(version) || version < 1) throw new Error('Request version is required');
    if (typeof enqueue !== 'boolean' || (enqueue && decision !== 'approved')) throw new Error('Invalid queue action');
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (enqueue && !this.isQueueEligible(this.get(id))) throw new Error('A G-code or GX file with material, estimated time and filament weight is required');
      const result = this.db.prepare(`UPDATE print_requests SET status = ?, decided_by = ?, decided_at = ?, decision_reason = ?, updated_at = ?
        WHERE id = ? AND status = 'pending' AND version = ?`).run(decision, actor.id, now, reason.trim(), now, id, version);
      if (!result.changes) throw Object.assign(new Error('Request is missing or no longer pending at this version'), { status: 409 });
      this.db.prepare('UPDATE request_versions SET decision = ?, decided_by = ?, decided_at = ?, decision_reason = ? WHERE request_id = ? AND version = ?').run(decision, actor.id, now, reason.trim(), id, version);
      saveCost(actor, now);
      if (enqueue) this.enter(id, version, actor.id, 'approved', now);
      this.db.exec('COMMIT');
      return this.get(id);
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  enqueue(id, actor, { version }) {
    if (!can(actor, 'print:submit')) throw Object.assign(new Error('Your account cannot add requests to the queue'), { status: 403 });
    if (!Number.isSafeInteger(version) || version < 1) throw new Error('Request version is required');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const item = this.get(id);
      if (!item || item.ownerId !== actor.id) throw Object.assign(new Error('Only the owner can add an approved request to the queue'), { status: 403 });
      this.settled(id);
      this.unprinted(id);
      if (item.status !== 'approved' || item.version !== version || item.queued) throw Object.assign(new Error('Request changed, is not approved, or is already in the queue'), { status: 409 });
      if (!this.isQueueEligible(item)) throw new Error('A G-code or GX file with material, estimated time and filament weight is required');
      this.enter(id, version, actor.id, 'enqueued');
      this.db.exec('COMMIT');
      return this.get(id);
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  isQueueEligible(item) {
    return !!item && /\.(gcode|gx)$/i.test(item.fileName) && !!item.estimate && Number.isFinite(item.grams) && item.grams > 0 && !!item.material;
  }
  replace(id, actor, { fileName, file, version, message, source = null }) {
    if (typeof message !== 'string' || !message.trim() || message.length > 1000) throw new Error('A revision message is required (up to 1000 characters)');
    if (typeof fileName !== 'string' || !fileName.trim() || fileName.length > 200 || /[\/\\\x00-\x1f]/.test(fileName)) throw new Error('Invalid file name');
    if (!Buffer.isBuffer(file) || file.length === 0) throw new Error('File must not be empty');
    if (!Number.isSafeInteger(version) || version < 1) throw new Error('Request version is required');
    const now = Date.now(), hash = crypto.createHash('sha256').update(file).digest('hex');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.settled(id);
      this.unprinted(id);
      this.leave(id, version, actor.id, 'replaced', now);
      const changed = this.db.prepare(`UPDATE print_requests SET file_name = ?, file_sha256 = ?, file_data = ?, version = version + 1,
        status = 'pending', decided_by = NULL, decided_at = NULL, decision_reason = NULL, updated_at = ?
        WHERE id = ? AND owner_id = ? AND version = ? AND status IN ('pending', 'approved', 'rejected')`).run(fileName.trim(), hash, file, now, id, actor.id, version);
      if (!changed.changes) throw Object.assign(new Error('Request changed or cannot be edited'), { status: 409 });
      this.db.prepare('INSERT INTO request_versions (request_id, version, file_name, file_sha256, file_data, submitted_by, submitted_at, message, library_id, library_version) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, version + 1, fileName.trim(), hash, file, actor.id, now, message.trim(), source?.id ?? null, source?.version ?? null);
      this.db.exec('COMMIT');
      return this.get(id);
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  history(id) {
    return this.db.prepare(`SELECT version, file_name AS fileName, file_sha256 AS fileSha256, submitted_by AS submittedBy,
      submitted_at AS submittedAt, decision, decided_by AS decidedBy, decided_at AS decidedAt,
      decision_reason AS decisionReason, message, library_version AS libraryVersion FROM request_versions WHERE request_id = ? ORDER BY version DESC`).all(id).map((row) => ({ ...row }));
  }
  timeline(item, dispatch, attempts) {
    const events = [];
    const add = (kind, at, version, actorId, extra = {}) => {
      if (at != null) events.push({ kind, at, version, actor: actorId ? this.ownerName(actorId) || 'Former member' : null, ...extra });
    };
    for (const v of this.history(item.id).reverse()) {
      add(v.version === 1 ? 'submitted' : 'revised', v.submittedAt, v.version, v.submittedBy, { file: v.fileName, note: v.message || (v.version === 1 ? item.notes : '') });
      if (v.decision) add(v.decision, v.decidedAt, v.version, v.decidedBy, { note: v.decisionReason });
    }
    for (const q of this.queueHistory(item.id))
      add(q.event, q.occurredAt, q.version, q.actorId, { cause: q.cause, from: q.fromPosition, to: q.toPosition, note: q.reason });
    if (item.status === 'cancelled') add('cancelled', item.updatedAt, item.version, item.ownerId);
    const starts = this.db.prepare('SELECT id, request_version AS version, actor_id AS actor FROM print_dispatches WHERE request_id = ? ORDER BY created_at, rowid').all(item.id);
    for (const start of starts)
      for (const event of dispatch.events(start.id))
        add('dispatch-' + event.state, event.at, start.version, event.actorId || start.actor);
    for (const attempt of attempts.ofRequest(item.id)) {
      const start = starts.find((s) => s.id === attempt.dispatchId);
      add('print-started', attempt.startedAt, attempt.version, start?.actor);
      add('print-' + attempt.outcome, attempt.endedAt, attempt.version, attempt.outcomeBy);
    }
    return events.sort((a, b) => a.at - b.at);
  }
  queueRevision() { return this.db.prepare('SELECT revision FROM request_queue_state WHERE id = 1').get().revision; }
  queued() {
    return this.db.prepare(`SELECT r.id FROM request_queue q
      JOIN print_requests r ON r.id = q.request_id WHERE r.status = 'approved' ORDER BY q.position, r.id`).all()
      .map(({ id }) => this.get(id)).filter((item) => this.isQueueEligible(item));
  }
  // Without "all", someone else's request shows who asked and what it takes to
  // print, but nothing that tells what it is.
  queue(actor) {
    const all = can(actor, 'queue:view', 'all');
    return { revision: this.queueRevision(), items: this.queued().map((item, index) => {
      const { id, title, version, ownerId, ownerName, material, estimate, grams, filament } = item;
      const mine = ownerId === actor.id;
      return {
        position: index + 1, ...(all ? { ownerId } : { mine }), ownerName, material, estimate, grams, filament,
        ...(all || mine ? { id, title, version } : {}),
      };
    }) };
  }
  // What's going to the printer has to stay as it was approved until it's known
  // whether the print started.
  settled(id) {
    if (this.dispatching(id)) throw Object.assign(new Error('This request is being sent to a printer. Try again once the start is settled.'), { status: 409 });
  }
  // One request is one finished print. A failed or cancelled one can go again;
  // after a completed one, printing again or a new version is a new request.
  unprinted(id) {
    const outcome = this.get(id)?.printOutcome;
    if (outcome === 'printing') throw Object.assign(new Error('This request is being printed.'), { status: 409 });
    if (outcome === 'completed') throw Object.assign(new Error('This request was already printed. Make a new request to print it again.'), { status: 409 });
  }
  // The only ways in and out of the queue. Both run inside the caller's
  // transaction, so the queue, its revision and its log always agree.
  enter(id, version, actorId, cause, now = Date.now()) {
    this.db.prepare('INSERT INTO request_queue (request_id, position) VALUES (?, COALESCE((SELECT MAX(position) + 1 FROM request_queue), 1))').run(id);
    this.db.exec('UPDATE request_queue_state SET revision = revision + 1 WHERE id = 1');
    this.logQueue({ id, version, event: 'entered', cause, actorId, now, to: this.queued().length });
  }
  // Call it before changing the request itself: the log keeps the place it had.
  leave(id, version, actorId, cause, now = Date.now()) {
    const from = this.queued().findIndex((item) => item.id === id) + 1 || null;
    if (!this.db.prepare('DELETE FROM request_queue WHERE request_id = ?').run(id).changes) return false;
    this.db.exec('UPDATE request_queue_state SET revision = revision + 1 WHERE id = 1');
    this.logQueue({ id, version, event: 'left', cause, actorId, now, from });
    return true;
  }
  logQueue({ id, version, event, cause, actorId, now, from = null, to = null, reason = '' }) {
    this.db.prepare(`INSERT INTO request_queue_log (request_id, version, event, cause, actor_id, occurred_at, from_position, to_position, reason)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, version, event, cause, actorId, now, from, to, reason);
  }
  // When a request entered, moved in and left the queue, oldest first.
  queueHistory(id) {
    return this.db.prepare(`SELECT version, event, cause, actor_id AS actorId, occurred_at AS occurredAt,
      from_position AS fromPosition, to_position AS toPosition, reason
      FROM request_queue_log WHERE request_id = ? ORDER BY id`).all(id).map((row) => ({ ...row }));
  }
  // Takes a request out of the queue. It stays approved, so its owner can add it again.
  withdraw(id, actor, { version, revision }) {
    if (!Number.isSafeInteger(version) || version < 1) throw new Error('Request version is required');
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error('Queue revision is required');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const item = this.get(id);
      const allowed = item && (can(actor, 'queue:withdraw') || (item.ownerId === actor.id && can(actor, 'print:submit')));
      if (!allowed) throw Object.assign(new Error('You don’t have permission to remove this request from the queue'), { status: 403 });
      if (this.dispatching(id)) throw Object.assign(new Error('This request is being sent to a printer and can’t be removed from the queue'), { status: 409 });
      if (!item.queued || item.version !== version || revision !== this.queueRevision()) throw Object.assign(new Error('Queue changed; refresh and try again'), { status: 409 });
      this.leave(id, version, actor.id, 'withdrawn');
      this.db.exec('COMMIT');
      return this.get(id);
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  cancel(id, actor, version) {
    if (!can(actor, 'print:submit')) throw Object.assign(new Error('Your account cannot cancel requests'), { status: 403 });
    if (!Number.isSafeInteger(version) || version < 1) throw new Error('Request version is required');
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.settled(id);
      this.unprinted(id);
      this.leave(id, version, actor.id, 'cancelled', now);
      const result = this.db.prepare(`UPDATE print_requests SET status = 'cancelled', updated_at = ?
        WHERE id = ? AND owner_id = ? AND version = ? AND status IN ('pending', 'approved')`).run(now, id, actor.id, version);
      if (!result.changes) throw Object.assign(new Error('Request cannot be cancelled or has changed'), { status: 409 });
      this.db.exec('COMMIT');
      return this.get(id);
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  reorder(actor, { revision, order, reason = '' }) {
    if (!can(actor, 'queue:manage')) throw Object.assign(new Error('You don’t have permission to reorder the queue'), { status: 403 });
    if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(order) || order.some((id) => typeof id !== 'string') || new Set(order).size !== order.length) throw new Error('Invalid queue order');
    if (typeof reason !== 'string' || reason.length > 1000) throw new Error('Invalid reorder reason');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const current = this.queued(), now = Date.now();
      const oldOrder = current.map((item) => item.id);
      if (revision !== this.queueRevision() || order.length !== oldOrder.length || order.some((id) => !oldOrder.includes(id))) throw Object.assign(new Error('Queue changed; refresh and try again'), { status: 409 });
      const update = this.db.prepare('UPDATE request_queue SET position = ? WHERE request_id = ?');
      order.forEach((id, index) => update.run(index + 1, id));
      this.db.prepare('INSERT INTO request_queue_events (actor_id, occurred_at, reason, old_order, new_order) VALUES (?, ?, ?, ?, ?)').run(actor.id, now, reason.trim(), JSON.stringify(oldOrder), JSON.stringify(order));
      current.forEach(({ id, version }, index) => {
        const to = order.indexOf(id);
        if (to !== index) this.logQueue({ id, version, event: 'moved', cause: 'reordered', actorId: actor.id, now, from: index + 1, to: to + 1, reason: reason.trim() });
      });
      this.db.exec('UPDATE request_queue_state SET revision = revision + 1 WHERE id = 1');
      const result = this.queue(actor);
      this.db.exec('COMMIT');
      return result;
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  thumbnail(id) {
    const item = this.get(id);
    if (!item) return null;
    if (/\.3mf$/i.test(item.fileName)) {
      try { return zipPreview(Buffer.from(this.file(id))); } catch { return null; }
    }
    const row = this.db.prepare('SELECT substr(file_data, 1, 2097152) AS head FROM print_requests WHERE id = ?').get(id);
    return row ? embeddedThumbnail(Buffer.from(row.head)) : null;
  }
  // Which library versions open requests were made from, as a test for the
  // library's cleanup. A request keeps its own copy of the file regardless.
  libraryInUse() {
    const rows = this.db.prepare(`SELECT v.library_id AS id, v.library_version AS version FROM request_versions v
      JOIN print_requests r ON r.id = v.request_id AND r.version = v.version
      WHERE v.library_id IS NOT NULL AND r.status IN ('pending', 'approved')`).all();
    const used = new Set(rows.map((row) => `${row.id}:${row.version}`));
    return (id, version) => used.has(`${id}:${version}`);
  }
  // Notify the owner only after a dispatch or a person confirms the request.
  ofJob(job) {
    const row = this.db.prepare(`SELECT request_id AS id FROM print_attempts
      WHERE job_id = ? AND certainty = 'confirmed' AND removed_at IS NULL AND request_id IS NOT NULL`).get(job.id);
    return row ? this.get(row.id) : null;
  }
  // The current file of someone's own request, to make a new one from it.
  copy(id, actor, version) {
    const item = this.get(id);
    if (!item || item.ownerId !== actor.id) throw Object.assign(new Error('Unknown request'), { status: 404 });
    if (item.version !== version) throw Object.assign(new Error('Request version changed'), { status: 409 });
    const { source, sourceVersion } = this.db.prepare('SELECT library_id AS source, library_version AS sourceVersion FROM request_versions WHERE request_id = ? AND version = ?').get(id, version);
    return { fileName: item.fileName, file: Buffer.from(this.file(id)), source: source && { id: source, version: sourceVersion } };
  }
  file(id) { return this.db.prepare('SELECT file_data AS data FROM print_requests WHERE id = ?').get(id)?.data; }
}

// The filament presets a G-code was sliced with, without the printer they're for.
function filamentNames(text) {
  const [, list] = text.match(/^;\s*filament_settings_id\s*=\s*(.+)/im) || [];
  const names = (list?.match(/"[^"]*"|[^;"]+/g) || []).map((name) => name.replace(/"/g, '').split('@')[0].trim());
  return [...new Set(names.filter(Boolean))].join(', ').slice(0, 200) || null;
}

// Which library file a request version came from.
const libraryMigration = `
  BEGIN IMMEDIATE;
  ALTER TABLE request_versions ADD COLUMN library_id TEXT;
  ALTER TABLE request_versions ADD COLUMN library_version INTEGER;
  PRAGMA user_version = 17;
  COMMIT;`;

// Which request each print was for.
const jobsMigration = `
  BEGIN IMMEDIATE;
  CREATE TABLE request_jobs (
    job_id TEXT PRIMARY KEY, request_id TEXT NOT NULL, version INTEGER NOT NULL, outcome TEXT NOT NULL
  );
  CREATE INDEX request_jobs_request ON request_jobs(request_id, version);
  PRAGMA user_version = 22;
  COMMIT;`;

// Every entry, exit and move in the queue, one row per request. `cause` says how
// it happened. Earlier moves come from the whole orders kept until now; when
// requests entered or left before this wasn't recorded.
const queueLogMigration = `
  BEGIN IMMEDIATE;
  CREATE TABLE request_queue_log (
    id INTEGER PRIMARY KEY, request_id TEXT NOT NULL REFERENCES print_requests(id), version INTEGER NOT NULL,
    event TEXT NOT NULL CHECK(event IN ('entered', 'left', 'moved')), cause TEXT NOT NULL,
    actor_id TEXT, occurred_at INTEGER NOT NULL, from_position INTEGER, to_position INTEGER, reason TEXT NOT NULL
  );
  CREATE INDEX request_queue_log_request ON request_queue_log(request_id, id);
  INSERT INTO request_queue_log (request_id, version, event, cause, actor_id, occurred_at, from_position, to_position, reason)
    SELECT r.id, COALESCE((SELECT MAX(v.version) FROM request_versions v WHERE v.request_id = r.id AND v.submitted_at <= e.occurred_at), 1),
      'moved', 'reordered', e.actor_id, e.occurred_at, o.key + 1, n.key + 1, e.reason
    FROM request_queue_events e JOIN json_each(e.old_order) o JOIN json_each(e.new_order) n ON n.value = o.value
      JOIN print_requests r ON r.id = o.value
    WHERE n.key <> o.key ORDER BY e.id, n.key;
  PRAGMA user_version = 24;
  COMMIT;`;

module.exports = { PrintRequests, libraryMigration, jobsMigration, queueLogMigration };

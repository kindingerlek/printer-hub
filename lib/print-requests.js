const crypto = require('node:crypto');
const { sniff, embeddedThumbnail, zipPreview } = require('./library');
const { can } = require('./permissions');

// The file never enters the shared library or an SSE event. Requests and their
// current file are changed together in SQLite, so approval names one version.
class PrintRequests {
  constructor(db, ownerName = () => null) { this.db = db; this.ownerName = ownerName; }
  get(id) {
    const row = this.db.prepare(`SELECT id, owner_id AS ownerId, title, notes, status,
      file_name AS fileName, file_sha256 AS fileSha256, version, created_at AS createdAt,
      updated_at AS updatedAt, decided_by AS decidedBy, decided_at AS decidedAt,
      decision_reason AS decisionReason, EXISTS(SELECT 1 FROM request_queue WHERE request_id = print_requests.id) AS queued,
      (SELECT library_version FROM request_versions v WHERE v.request_id = print_requests.id AND v.version = print_requests.version) AS libraryVersion
      FROM print_requests WHERE id = ?`).get(id);
    if (!row) return null;
    if (/\.(gcode|gx)$/i.test(row.fileName)) {
      const file = this.db.prepare('SELECT substr(file_data, 1, 262144) AS head, substr(file_data, -262144) AS tail FROM print_requests WHERE id = ?').get(id);
      const metadata = sniff(Buffer.concat([Buffer.from(file.head), Buffer.from('\n'), Buffer.from(file.tail)]));
      Object.assign(row, metadata);
    }
    return { ...row, ownerName: this.ownerName(row.ownerId), queued: !!row.queued };
  }
  list(actor) {
    const rows = !can(actor, 'requests:view', 'all')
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
  decide(id, actor, { decision, reason, version, enqueue = false }) {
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
      if (enqueue) {
        this.db.prepare('INSERT INTO request_queue (request_id, position) VALUES (?, COALESCE((SELECT MAX(position) + 1 FROM request_queue), 1))').run(id);
        this.db.exec('UPDATE request_queue_state SET revision = revision + 1 WHERE id = 1');
      }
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
      if (item.status !== 'approved' || item.version !== version || item.queued) throw Object.assign(new Error('Request changed, is not approved, or is already in the queue'), { status: 409 });
      if (!this.isQueueEligible(item)) throw new Error('A G-code or GX file with material, estimated time and filament weight is required');
      this.db.prepare('INSERT INTO request_queue (request_id, position) VALUES (?, COALESCE((SELECT MAX(position) + 1 FROM request_queue), 1))').run(id);
      this.db.exec('UPDATE request_queue_state SET revision = revision + 1 WHERE id = 1');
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
      const changed = this.db.prepare(`UPDATE print_requests SET file_name = ?, file_sha256 = ?, file_data = ?, version = version + 1,
        status = 'pending', decided_by = NULL, decided_at = NULL, decision_reason = NULL, updated_at = ?
        WHERE id = ? AND owner_id = ? AND version = ? AND status IN ('pending', 'approved', 'rejected')`).run(fileName.trim(), hash, file, now, id, actor.id, version);
      if (!changed.changes) throw Object.assign(new Error('Request changed or cannot be edited'), { status: 409 });
      if (this.db.prepare('DELETE FROM request_queue WHERE request_id = ?').run(id).changes) this.db.exec('UPDATE request_queue_state SET revision = revision + 1 WHERE id = 1');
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
  queue(actor) {
    const revision = this.db.prepare('SELECT revision FROM request_queue_state WHERE id = 1').get().revision;
    const rows = this.db.prepare(`SELECT r.id, r.owner_id AS ownerId, r.title FROM request_queue q
      JOIN print_requests r ON r.id = q.request_id WHERE r.status = 'approved' ORDER BY q.position, r.id`).all();
    const eligible = rows.filter((row) => this.isQueueEligible(this.get(row.id)));
    return { revision, items: eligible.map((row, index) => !can(actor, 'queue:view', 'all')
      ? { position: index + 1, mine: row.ownerId === actor.id, ...(row.ownerId === actor.id ? { id: row.id, title: row.title } : {}) }
      : { position: index + 1, id: row.id, ownerId: row.ownerId, ownerName: this.ownerName(row.ownerId), title: row.title }) };
  }
  cancel(id, actor, version) {
    if (!can(actor, 'print:submit')) throw Object.assign(new Error('Your account cannot cancel requests'), { status: 403 });
    if (!Number.isSafeInteger(version) || version < 1) throw new Error('Request version is required');
    const now = Date.now();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = this.db.prepare(`UPDATE print_requests SET status = 'cancelled', updated_at = ?
        WHERE id = ? AND owner_id = ? AND version = ? AND status IN ('pending', 'approved')`).run(now, id, actor.id, version);
      if (!result.changes) throw Object.assign(new Error('Request cannot be cancelled or has changed'), { status: 409 });
      if (this.db.prepare('DELETE FROM request_queue WHERE request_id = ?').run(id).changes) this.db.exec('UPDATE request_queue_state SET revision = revision + 1 WHERE id = 1');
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
      const current = this.queue(actor);
      const oldOrder = current.items.map((item) => item.id);
      if (revision !== current.revision || order.length !== oldOrder.length || order.some((id) => !oldOrder.includes(id))) throw Object.assign(new Error('Queue changed; refresh and try again'), { status: 409 });
      const update = this.db.prepare('UPDATE request_queue SET position = ? WHERE request_id = ?');
      order.forEach((id, index) => update.run(index + 1, id));
      this.db.prepare('INSERT INTO request_queue_events (actor_id, occurred_at, reason, old_order, new_order) VALUES (?, ?, ?, ?, ?)').run(actor.id, Date.now(), reason.trim(), JSON.stringify(oldOrder), JSON.stringify(order));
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
  // Ties a print to the queued request it's for: the first one in the queue with
  // this very file, or with this name if the file didn't come from the library.
  // One that already printed, or is printing, doesn't take another print.
  linkJob(job, { sha256 = null, name = null }) {
    const row = this.db.prepare(`SELECT r.id FROM request_queue q JOIN print_requests r ON r.id = q.request_id
      WHERE r.status = 'approved' AND (r.file_sha256 = ? OR r.file_name = ?) AND NOT EXISTS (
        SELECT 1 FROM request_jobs j WHERE j.request_id = r.id AND j.version = r.version AND j.outcome IN ('printing', 'completed'))
      ORDER BY q.position, r.id LIMIT 1`).get(sha256, name);
    if (row) this.assignJob(row.id, job);
    return row?.id || null;
  }
  assignJob(id, job) {
    this.db.prepare(`INSERT OR REPLACE INTO request_jobs (job_id, request_id, version, outcome)
      SELECT ?, id, version, ? FROM print_requests WHERE id = ?`).run(job.id, job.outcome, id);
  }
  // The request a print is for, noting how the print is going.
  ofJob(job) {
    const row = this.db.prepare('SELECT request_id AS id, outcome FROM request_jobs WHERE job_id = ?').get(job.id);
    if (!row) return null;
    if (row.outcome !== job.outcome) this.db.prepare('UPDATE request_jobs SET outcome = ? WHERE job_id = ?').run(job.outcome, job.id);
    return this.get(row.id);
  }
  file(id) { return this.db.prepare('SELECT file_data AS data FROM print_requests WHERE id = ?').get(id)?.data; }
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

module.exports = { PrintRequests, libraryMigration, jobsMigration };

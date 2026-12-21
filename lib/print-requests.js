const crypto = require('node:crypto');
const { sniff, embeddedThumbnail, zipPreview } = require('./library');

// The file never enters the shared library or an SSE event. Requests and their
// current file are changed together in SQLite, so approval names one version.
class PrintRequests {
  constructor(db) { this.db = db; }
  get(id) {
    const row = this.db.prepare(`SELECT id, owner_id AS ownerId, title, notes, status,
      file_name AS fileName, file_sha256 AS fileSha256, version, created_at AS createdAt,
      updated_at AS updatedAt, decided_by AS decidedBy, decided_at AS decidedAt,
      decision_reason AS decisionReason, EXISTS(SELECT 1 FROM request_queue WHERE request_id = print_requests.id) AS queued FROM print_requests WHERE id = ?`).get(id);
    if (!row) return null;
    if (/\.(gcode|gx)$/i.test(row.fileName)) {
      const file = this.db.prepare('SELECT substr(file_data, 1, 262144) AS head, substr(file_data, -262144) AS tail FROM print_requests WHERE id = ?').get(id);
      const metadata = sniff(Buffer.concat([Buffer.from(file.head), Buffer.from('\n'), Buffer.from(file.tail)]));
      Object.assign(row, metadata);
    }
    return { ...row, queued: !!row.queued };
  }
  list(actor) {
    const rows = !['admin', 'operator'].includes(actor.role)
      ? this.db.prepare('SELECT id FROM print_requests WHERE owner_id = ? ORDER BY created_at DESC, id DESC').all(actor.id)
      : this.db.prepare('SELECT id FROM print_requests ORDER BY created_at DESC, id DESC').all();
    return rows.map(({ id }) => this.get(id));
  }
  create(actor, { title, notes = '', fileName, file }) {
    if (!['admin', 'operator', 'member'].includes(actor.role)) throw Object.assign(new Error('Your role cannot submit requests'), { status: 403 });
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
      this.db.prepare('INSERT INTO request_versions (request_id, version, file_name, file_sha256, file_data, submitted_by, submitted_at) VALUES (?, 1, ?, ?, ?, ?, ?)').run(id, fileName.trim(), hash, file, actor.id, now);
      this.db.exec('COMMIT');
      return this.get(id);
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  decide(id, actor, { decision, reason, version, enqueue = false }) {
    if (!['admin', 'operator'].includes(actor.role)) throw Object.assign(new Error('Only operators can decide requests'), { status: 403 });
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
    if (!['admin', 'operator', 'member'].includes(actor.role)) throw Object.assign(new Error('Your role cannot add requests to the queue'), { status: 403 });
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
  replace(id, actor, { fileName, file, version, message }) {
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
      this.db.prepare('INSERT INTO request_versions (request_id, version, file_name, file_sha256, file_data, submitted_by, submitted_at, message) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(id, version + 1, fileName.trim(), hash, file, actor.id, now, message.trim());
      this.db.exec('COMMIT');
      return this.get(id);
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  history(id) {
    return this.db.prepare(`SELECT version, file_name AS fileName, file_sha256 AS fileSha256, submitted_by AS submittedBy,
      submitted_at AS submittedAt, decision, decided_by AS decidedBy, decided_at AS decidedAt,
      decision_reason AS decisionReason, message FROM request_versions WHERE request_id = ? ORDER BY version DESC`).all(id).map((row) => ({ ...row }));
  }
  queue(actor) {
    const revision = this.db.prepare('SELECT revision FROM request_queue_state WHERE id = 1').get().revision;
    const rows = this.db.prepare(`SELECT r.id, r.owner_id AS ownerId, r.title FROM request_queue q
      JOIN print_requests r ON r.id = q.request_id WHERE r.status = 'approved' ORDER BY q.position, r.id`).all();
    const eligible = rows.filter((row) => this.isQueueEligible(this.get(row.id)));
    return { revision, items: eligible.map((row, index) => !['admin', 'operator'].includes(actor.role)
      ? { position: index + 1, mine: row.ownerId === actor.id, ...(row.ownerId === actor.id ? { id: row.id, title: row.title } : {}) }
      : { position: index + 1, id: row.id, ownerId: row.ownerId, title: row.title }) };
  }
  cancel(id, actor, version) {
    if (!['admin', 'operator', 'member'].includes(actor.role)) throw Object.assign(new Error('Your role cannot cancel requests'), { status: 403 });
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
    if (!['admin', 'operator'].includes(actor.role)) throw Object.assign(new Error('Only admins and operators can reorder the queue'), { status: 403 });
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
  file(id) { return this.db.prepare('SELECT file_data AS data FROM print_requests WHERE id = ?').get(id)?.data; }
}

module.exports = { PrintRequests };

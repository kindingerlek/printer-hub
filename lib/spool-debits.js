class SpoolDebits {
  constructor(db, spoolman) {
    this.db = db; this.spoolman = spoolman;
    // A process may have stopped after the remote server applied a request.
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const now = Date.now();
      this.db.prepare("INSERT INTO spool_debit_events (job_id, spool_id, actor, occurred_at, action, reason) SELECT job_id, spool_id, 'system', ?, 'uncertain', 'Hub restarted during send' FROM spool_debits WHERE status = 'sending'").run(now);
      this.db.prepare("UPDATE spool_debits SET status = 'uncertain', updated_at = ? WHERE status = 'sending'").run(now);
      this.db.exec('COMMIT');
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  list(jobId) {
    return this.db.prepare('SELECT spool_id AS spoolId, grams, status, created_at AS createdAt, updated_at AS updatedAt, reason FROM spool_debits WHERE job_id = ? ORDER BY spool_id').all(jobId).map((row) => ({ ...row }));
  }
  event(jobId, spoolId, actor, action, reason) {
    this.db.prepare('INSERT INTO spool_debit_events (job_id, spool_id, actor, occurred_at, action, reason) VALUES (?, ?, ?, ?, ?, ?)').run(jobId, spoolId, actor, Date.now(), action, reason);
  }
  prepare(job, input, actor) {
    if (!['completed', 'failed', 'cancelled'].includes(job.outcome)) throw new Error('Only finished jobs can be reconciled');
    if (!this.spoolman.url) throw new Error('Spoolman is not configured');
    const spoolId = Number(input.spoolId), grams = Number(input.grams);
    if (!Number.isSafeInteger(spoolId) || spoolId <= 0 || !Number.isFinite(grams) || grams <= 0 || grams > 100000) throw new Error('Invalid spool or weight');
    if (input.soleWriter !== true || input.confirmed !== true) throw new Error('Confirm the weight and that no other integration records this usage');
    if (typeof input.reason !== 'string' || input.reason.trim().length < 3 || input.reason.length > 500) throw new Error('Provide a reason and weight source');
    const snapshot = this.db.prepare('SELECT slots_json FROM job_filament_snapshots WHERE job_id = ?').get(job.id);
    if (!snapshot || !JSON.parse(snapshot.slots_json).some((slot) => slot.spoolmanId === spoolId)) throw new Error('Spool was not recorded for this job');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const old = this.db.prepare('SELECT * FROM spool_debits WHERE job_id = ? AND spool_id = ?').get(job.id, spoolId);
      if (old) throw Object.assign(new Error('This spool already has a debit for this job'), { status: 409 });
      const now = Date.now();
      this.db.prepare("INSERT INTO spool_debits VALUES (?, ?, ?, 'prepared', ?, ?, ?, ?, ?)").run(job.id, spoolId, grams, actor, now, input.reason.trim(), now, this.spoolman.url.toString());
      this.event(job.id, spoolId, actor, 'prepared', input.reason.trim());
      this.db.exec('COMMIT');
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
    return this.list(job.id);
  }
  async send(job, spoolId, actor) {
    if (!['completed', 'failed', 'cancelled'].includes(job.outcome)) throw new Error('Only finished jobs can be reconciled');
    spoolId = Number(spoolId);
    this.db.exec('BEGIN IMMEDIATE');
    let debit;
    try {
      debit = this.db.prepare('SELECT * FROM spool_debits WHERE job_id = ? AND spool_id = ?').get(job.id, spoolId);
      if (!debit || debit.status !== 'prepared') throw Object.assign(new Error('Debit is not ready to send'), { status: 409 });
      if (!this.spoolman.url || debit.spool_url !== this.spoolman.url.toString()) throw Object.assign(new Error('Spoolman instance changed; review the debit'), { status: 409 });
      this.db.prepare("UPDATE spool_debits SET status = 'sending', updated_at = ? WHERE job_id = ? AND spool_id = ?").run(Date.now(), job.id, spoolId);
      this.event(job.id, spoolId, actor, 'sending', ''); this.db.exec('COMMIT');
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
    try {
      await this.spoolman.useWeight(spoolId, debit.grams);
      this.db.exec('BEGIN IMMEDIATE');
      this.db.prepare("UPDATE spool_debits SET status = 'applied', updated_at = ? WHERE job_id = ? AND spool_id = ? AND status = 'sending'").run(Date.now(), job.id, spoolId);
      this.event(job.id, spoolId, actor, 'applied', ''); this.db.exec('COMMIT');
    } catch (err) {
      try { this.db.exec('ROLLBACK'); } catch { /* no active transaction */ }
      this.db.exec('BEGIN IMMEDIATE');
      this.db.prepare("UPDATE spool_debits SET status = 'uncertain', updated_at = ? WHERE job_id = ? AND spool_id = ? AND status = 'sending'").run(Date.now(), job.id, spoolId);
      this.event(job.id, spoolId, actor, 'uncertain', 'Remote result could not be confirmed'); this.db.exec('COMMIT');
    }
    return this.list(job.id);
  }
  // What is left to record of a job's estimated usage.
  pending(jobId, usage) {
    if (!usage?.length) return [];
    const recorded = new Set(this.list(jobId).map((debit) => debit.spoolId));
    return usage.filter((entry) => !recorded.has(entry.spoolId));
  }
  // Prepare and send the estimate in one step, exactly as the person saw it.
  async confirm(job, usage, input, actor, reason = 'Slicer estimate, confirmed') {
    const pending = this.pending(job.id, usage);
    const seen = Array.isArray(input.spools) ? input.spools.map((entry) => [entry?.spoolId, entry?.grams]) : null;
    if (!pending.length || JSON.stringify(seen) !== JSON.stringify(pending.map((entry) => [entry.spoolId, entry.grams])))
      throw Object.assign(new Error('The usage to record has changed. Refresh and try again.'), { status: 409 });
    // Find an outage or a missing spool before anything is written.
    for (const { spoolId } of pending) {
      let spool;
      try { spool = await this.spoolman.spool(spoolId); } catch (err) {
        if (err.status === 404) throw new Error(`Spool #${spoolId} no longer exists in Spoolman`);
        throw Object.assign(new Error('Spoolman is unavailable. Nothing was recorded.'), { retry: true });
      }
      if (spool?.id !== spoolId) throw new Error('Invalid Spoolman response');
    }
    for (const { spoolId, grams } of pending)
      this.prepare(job, { spoolId, grams, reason, soleWriter: input.soleWriter, confirmed: true }, actor);
    for (const { spoolId } of pending) await this.send(job, spoolId, actor);
    return this.list(job.id);
  }
  resolve(jobId, spoolId, input, actor) {
    if (!['applied', 'not_applied'].includes(input.resolution) || typeof input.reason !== 'string' || input.reason.trim().length < 3 || input.reason.length > 500) throw new Error('Provide a resolution and evidence');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const state = input.resolution === 'applied' ? 'applied' : 'prepared';
      const changed = this.db.prepare("UPDATE spool_debits SET status = ?, updated_at = ? WHERE job_id = ? AND spool_id = ? AND status = 'uncertain'").run(state, Date.now(), jobId, Number(spoolId));
      if (!changed.changes) throw Object.assign(new Error('Debit is not awaiting review'), { status: 409 });
      this.event(jobId, Number(spoolId), actor, `resolved_${input.resolution}`, input.reason.trim());
      this.db.exec('COMMIT');
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
    return this.list(jobId);
  }
}
module.exports = { SpoolDebits };

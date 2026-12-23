// One record per print in the job log: the start it came from, the request and
// version it was for, how sure that is, and the filament it used. Only what is
// confirmed has a responsible user. Nothing here charges anyone.
const path = require('node:path');
const { can } = require('./permissions');
const { safeName } = require('./library');

const ENDED = ['completed', 'failed', 'cancelled'];
const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const round = (grams) => Math.round(grams * 1000) / 1000;

const COLUMNS = `job_id AS jobId, printer_id AS printerId, file_name AS fileName, started_at AS startedAt, ended_at AS endedAt,
  outcome, outcome_by AS outcomeBy, dispatch_id AS dispatchId, certainty, origin, request_id AS requestId, version, owner_id AS ownerId,
  candidates, decided_by AS decidedBy, decided_at AS decidedAt, reconciled_at AS reconciledAt, reconciled_by AS reconciledBy,
  usage, revision, removed_at AS removedAt`;
const read = (row) => (row ? { ...row, candidates: JSON.parse(row.candidates), usage: row.usage && JSON.parse(row.usage) } : null);
const find = (db, jobId) => read(db.prepare(`SELECT ${COLUMNS} FROM print_attempts WHERE job_id = ?`).get(jobId));

// ---- Steps that run inside the caller's transaction ----------------------------

function log(db, jobId, actor, action, detail = {}, reason = '') {
  db.prepare('INSERT INTO print_attempt_events (job_id, at, actor_id, action, detail, reason) VALUES (?, ?, ?, ?, ?, ?)')
    .run(jobId, Date.now(), actor, action, JSON.stringify(detail), reason);
}
function create(db, job) {
  const { changes } = db.prepare(`INSERT OR IGNORE INTO print_attempts (job_id, printer_id, file_name, started_at, ended_at, outcome, certainty)
    VALUES (?, ?, ?, ?, ?, ?, 'external')`).run(job.id, job.printerId ?? null, job.file ?? null, job.startedAt ?? null, job.endedAt ?? null, job.outcome || 'unknown');
  if (changes) log(db, job.id, null, 'opened');
}
function setLink(db, jobId, { certainty, origin = null, requestId = null, version = null, ownerId = null, candidates = [] }, actor = null, reason = '') {
  const before = find(db, jobId);
  db.prepare(`UPDATE print_attempts SET certainty = ?, origin = ?, request_id = ?, version = ?, owner_id = ?, candidates = ?,
    decided_by = ?, decided_at = ?, revision = revision + 1 WHERE job_id = ?`)
    .run(certainty, origin, requestId, version, ownerId, JSON.stringify(candidates), actor, actor && Date.now(), jobId);
  const brief = (row) => ({ certainty: row.certainty, requestId: row.requestId, version: row.version, ownerId: row.ownerId });
  log(db, jobId, actor, 'linked', { from: brief(before), to: { certainty, requestId, version, ownerId }, ...(candidates.length ? { candidates } : {}) }, reason);
}
// A print started here for a request. What a person said about it is kept.
function linkDispatched(db, job, { id, requestId, requestVersion }) {
  create(db, job);
  db.prepare('UPDATE print_attempts SET dispatch_id = ? WHERE job_id = ?').run(id, job.id);
  const row = find(db, job.id);
  if (row.origin === 'person' || (row.certainty === 'confirmed' && row.requestId === requestId)) return;
  const { ownerId } = db.prepare('SELECT owner_id AS ownerId FROM print_requests WHERE id = ?').get(requestId);
  setLink(db, job.id, { certainty: 'confirmed', origin: 'dispatch', requestId, version: requestVersion, ownerId });
}
// The filament of a print was put on someone's account. It has to be the person
// already confirmed for it, if any, so the two can't disagree.
function linkAssigned(db, jobId, { consumer, request = null, version = null }, actor) {
  create(db, { id: jobId });
  const row = find(db, jobId);
  if (row.certainty === 'confirmed') {
    const same = row.ownerId === consumer && (!request || !row.requestId || (row.requestId === request && row.version === version));
    if (!same) throw fail('This print was confirmed for someone else or another request. Change that in the job log first.', 409);
    if (!request || row.requestId) return;
  }
  setLink(db, jobId, { certainty: 'confirmed', origin: 'person', requestId: request, version: request && version, ownerId: consumer }, actor, 'Filament usage assigned');
}

class Attempts {
  constructor(db, { requests, assessment, telemetry, debits, name = () => null }) {
    Object.assign(this, { db, requests, assessment, telemetry, debits, name });
    this.actor = null; // who is editing the job log right now
  }
  step(work) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }

  // ---- For the rest of the hub ------------------------------------------------------

  ofJob(jobId) { return find(this.db, jobId); }
  // The prints confirmed for a request, oldest first.
  ofRequest(requestId) {
    return this.db.prepare(`SELECT ${COLUMNS} FROM print_attempts WHERE request_id = ? AND certainty = 'confirmed' AND removed_at IS NULL
      ORDER BY started_at, job_id`).all(requestId).map(read);
  }
  // The user responsible for a print, or null while that isn't confirmed.
  owner(jobId) { return this.db.prepare("SELECT owner_id AS id FROM print_attempts WHERE job_id = ? AND certainty = 'confirmed'").get(jobId)?.id ?? null; }
  activeOn(printerId) {
    return read(this.db.prepare(`SELECT ${COLUMNS} FROM print_attempts WHERE printer_id = ? AND outcome = 'printing' AND removed_at IS NULL
      ORDER BY started_at DESC LIMIT 1`).get(printerId));
  }
  // Outcome and grams per roll once reconciled, or null. `by` is null when the hub
  // did it. `rolls` fits composeFinal in cost-forecast.js; a roll with neither
  // `spoolmanId` nor `rollId` wasn't recorded.
  reconciled(jobId) {
    const row = find(this.db, jobId);
    if (!row?.reconciledAt) return null;
    return { at: row.reconciledAt, by: row.reconciledBy, outcome: row.outcome, rolls: row.usage, grams: round(row.usage.reduce((sum, roll) => sum + roll.grams, 0)) };
  }
  jobsOf(userId) {
    return new Set(this.db.prepare("SELECT job_id AS id FROM print_attempts WHERE owner_id = ? AND certainty = 'confirmed'").all(userId).map((row) => row.id));
  }
  // The usage is on someone's account, so nothing here may change any more.
  settled(jobId) {
    return !!this.db.prepare('SELECT 1 FROM spool_assignments WHERE job = ?1 UNION ALL SELECT 1 FROM attempt_closings WHERE job_id = ?1').get(jobId);
  }
  events(jobId) {
    return this.db.prepare('SELECT at, actor_id AS actorId, action, detail, reason FROM print_attempt_events WHERE job_id = ? ORDER BY seq')
      .all(jobId).map((row) => ({ ...row, detail: JSON.parse(row.detail) }));
  }

  // ---- What the job log shows ----------------------------------------------------------

  // A print was seen. `sha256` only when that content is known to be on the
  // printer; with just a name, a match is weaker and marked as such.
  opened(job, { dispatch = null, sha256 = null, name = null } = {}) {
    if (find(this.db, job.id)) return;
    this.step(() => {
      if (dispatch?.requestId) return linkDispatched(this.db, job, dispatch);
      create(this.db, job);
      if (dispatch) this.db.prepare('UPDATE print_attempts SET dispatch_id = ? WHERE job_id = ?').run(dispatch.id, job.id);
      const candidates = this.candidates(sha256, name);
      if (candidates.length) setLink(this.db, job.id, { certainty: candidates.length > 1 ? 'ambiguous' : 'suggested', candidates });
    });
  }
  // Approved requests, except those already printed or printing. `jobId` is a
  // print whose own suggestion doesn't count.
  unprinted(jobId = null) {
    return this.db.prepare(`SELECT r.id, r.version, r.file_name AS fileName, r.file_sha256 AS sha256,
        (SELECT library_id FROM request_versions v WHERE v.request_id = r.id AND v.version = r.version) AS libraryId
      FROM print_requests r LEFT JOIN request_queue q ON q.request_id = r.id
      WHERE r.status = 'approved' AND NOT EXISTS (
        SELECT 1 FROM print_attempts a WHERE a.outcome IN ('printing', 'completed') AND a.removed_at IS NULL AND a.job_id IS NOT ? AND (
          (a.request_id = r.id AND a.version = r.version) OR (a.certainty = 'suggested'
            AND json_extract(a.candidates, '$[0].requestId') = r.id AND json_extract(a.candidates, '$[0].version') = r.version)))
      ORDER BY q.position IS NULL, q.position, r.id`).all(jobId);
  }
  // Unprinted requests this could be.
  candidates(sha256, name) {
    return this.unprinted()
      .filter((r) => (sha256 ? r.sha256 === sha256 : !!name && safeName(r.fileName) === safeName(path.basename(name))))
      .map((r) => ({ requestId: r.id, version: r.version, match: sha256 ? 'file' : 'name' }));
  }

  // Requests a finished print may have been for: they asked for one of its files,
  // which are the one printed and the model it was sliced from.
  matching(jobId, files) {
    const names = new Set(files.filter((f) => f.name).map((f) => safeName(path.basename(f.name))));
    const ids = new Set(files.map((f) => f.id).filter(Boolean)), hashes = new Set(files.map((f) => f.sha256).filter(Boolean));
    return this.unprinted(jobId)
      .filter((r) => ids.has(r.libraryId) || hashes.has(r.sha256) || names.has(safeName(r.fileName)))
      .map((r) => r.id);
  }

  // Runs an edit of the job log in someone's name.
  by(actor, work) {
    this.actor = actor;
    try { return work(); } finally { this.actor = null; }
  }
  // The whole log, at startup and after an edit: also finds deleted entries.
  follow(jobs) {
    for (const job of jobs) this.sync(job);
    const known = new Set(jobs.map((job) => job.id));
    for (const { id } of this.db.prepare('SELECT job_id AS id FROM print_attempts WHERE removed_at IS NULL').all()) {
      if (known.has(id)) continue;
      this.step(() => {
        this.db.prepare('UPDATE print_attempts SET removed_at = ?, revision = revision + 1 WHERE job_id = ?').run(Date.now(), id);
        log(this.db, id, this.actor, 'removed');
      });
    }
  }
  // Any news about a job. The same news twice, or a job that reopens, stays the same attempt.
  sync(job) {
    const old = find(this.db, job.id);
    const ended = job.endedAt ?? null;
    if (!old || old.removedAt || old.startedAt !== job.startedAt || old.endedAt !== ended || old.outcome !== job.outcome)
      this.step(() => {
        if (!old) {
          create(this.db, job);
          // The hub stopped right after tying the print to its start.
          const start = this.db.prepare('SELECT id, request_id AS requestId, request_version AS requestVersion FROM print_dispatches WHERE job_id = ?').get(job.id);
          if (start?.requestId) linkDispatched(this.db, job, start);
          return;
        }
        this.db.prepare(`UPDATE print_attempts SET printer_id = ?, file_name = ?, started_at = ?, ended_at = ?, outcome = ?, removed_at = NULL,
          revision = revision + 1 WHERE job_id = ?`).run(job.printerId ?? null, job.file ?? null, job.startedAt ?? null, ended, job.outcome, job.id);
        // Records from before this existed only get their details filled in.
        if (old.startedAt == null || old.outcome === job.outcome) return;
        this.db.prepare('UPDATE print_attempts SET outcome_by = ? WHERE job_id = ?').run(this.actor, job.id);
        log(this.db, job.id, this.actor, 'outcome', { from: old.outcome, to: job.outcome });
        if (old.reconciledAt && !this.settled(job.id)) this.unreconcile(job.id, 'The outcome changed');
      });
    if (job.outcome !== 'completed') return;
    // What the hub worked out by itself follows a corrected estimate.
    let row = find(this.db, job.id);
    if (row.reconciledAt && !row.reconciledBy && !this.settled(job.id) && JSON.stringify(row.usage) !== JSON.stringify(this.certain(job, row))) {
      this.step(() => this.unreconcile(job.id, 'The estimate changed'));
      row = find(this.db, job.id);
    }
    if (!row.reconciledAt && row.certainty === 'confirmed') this.step(() => this.auto(job));
  }

  // ---- Filament ------------------------------------------------------------------------

  // Grams per roll as far as the hub can tell, adding up colors on the same roll.
  // `issues` says what a person has to look at; what has no sure roll is `unassigned`.
  estimate(job) {
    const review = this.assessment.get(job);
    const slots = review.slots || [];
    const issues = new Set();
    const rolls = new Map(), unassigned = [];
    const keyOf = (slot) => (slot.spoolmanId ? `spool:${slot.spoolmanId}` : `roll:${slot.localId}`);
    const source = job.outcome === 'completed' ? 'slicer' : job.stopUsage ? 'gcode' : 'progress';
    const lines = review.lines?.length ? review.lines : (job.filament || []).map(({ slot, grams }) => ({ slot, grams, uncertain: true }));
    if (!review.available) issues.add('snapshot');
    if (!lines.length || (job.filamentPlan || []).some((entry) => !(entry.grams > 0))) issues.add('weight');
    if (lines.length && !job.slotsKnown) issues.add('slot'); // guessed from the file
    for (const line of lines) {
      const known = Number.isFinite(line.grams) && line.grams >= 0 && !(line.grams === 0 && job.outcome === 'completed');
      if (!known) issues.add('weight');
      if (line.uncertain) {
        issues.add(line.spool && !line.spool.spoolmanId ? 'unlinked' : 'slot');
        unassigned.push({ slot: line.slot ?? null, grams: known ? round(line.grams) : null, roll: line.spool ? keyOf(line.spool) : null });
      } else if (known) {
        const key = keyOf(line.spool);
        const roll = rolls.get(key) || { roll: key, rollId: line.spool.localId ?? null, spoolmanId: line.spool.spoolmanId, material: line.spool.material ?? null, slots: [], grams: 0, source };
        if (!roll.slots.includes(line.slot)) roll.slots.push(line.slot);
        roll.grams = round(roll.grams + line.grams);
        rolls.set(key, roll);
      }
    }
    // What was taken off the stock by hand already had its weight reviewed.
    for (const debit of this.debits.list(job.id)) {
      if (debit.status !== 'applied') continue;
      const key = `spool:${debit.spoolId}`;
      const slot = slots.find((entry) => entry.spoolmanId === debit.spoolId);
      const roll = rolls.get(key) || { roll: key, rollId: slot?.localId ?? null, spoolmanId: debit.spoolId, material: slot?.material ?? null, slots: slot ? [slot.slot] : [], grams: null };
      if (roll.grams !== debit.grams) {
        Object.assign(roll, { grams: debit.grams, source: 'manual', reason: debit.reason });
        issues.add('debit');
      }
      rolls.set(key, roll);
    }
    return { rolls: [...rolls.values()], unassigned, issues: [...issues], options: this.options(job, slots) };
  }
  // The rolls that were in the printer, with what its own counter saw of each.
  options(job, slots) {
    const measured = new Map(this.telemetry.get(job.id).candidates.map((entry) => [entry.slot, entry.estimatedGrams]));
    const options = new Map();
    for (const slot of slots) {
      const roll = slot.spoolmanId ? `spool:${slot.spoolmanId}` : `roll:${slot.localId}`;
      const option = options.get(roll) || { roll, rollId: slot.localId ?? null, spoolmanId: slot.spoolmanId ?? null, material: slot.material ?? null, slots: [], telemetryGrams: null };
      option.slots.push(slot.slot);
      if (measured.get(slot.slot) != null) option.telemetryGrams = round((option.telemetryGrams || 0) + measured.get(slot.slot));
      options.set(roll, option);
    }
    return [...options.values()];
  }
  // The usage, when no part of it needs a person: a confirmed request or user, a
  // print seen to complete, and every slot, roll and weight known.
  certain(job, row) {
    if (row.certainty !== 'confirmed' || job.outcome !== 'completed' || !job.endedAt || job.manual || row.outcomeBy) return null;
    const { rolls, issues } = this.estimate(job);
    return issues.length || !rolls.length ? null : rolls;
  }
  auto(job) {
    const row = find(this.db, job.id);
    if (row.reconciledAt || this.settled(job.id)) return;
    const rolls = this.certain(job, row);
    if (rolls) this.saveUsage(job.id, rolls, null);
  }
  saveUsage(jobId, rolls, actor, reason = '', estimate) {
    this.db.prepare('UPDATE print_attempts SET usage = ?, reconciled_at = ?, reconciled_by = ?, revision = revision + 1 WHERE job_id = ?')
      .run(JSON.stringify(rolls), Date.now(), actor, jobId);
    log(this.db, jobId, actor, 'reconciled', { rolls, ...(estimate ? { estimate } : {}) }, reason);
  }
  unreconcile(jobId, reason) {
    const { usage } = find(this.db, jobId);
    this.db.prepare('UPDATE print_attempts SET usage = NULL, reconciled_at = NULL, reconciled_by = NULL, revision = revision + 1 WHERE job_id = ?').run(jobId);
    log(this.db, jobId, this.actor, 'reopened', { rolls: usage }, reason);
  }

  // ---- What a person decides ---------------------------------------------------------

  // The attempt as the person saw it, while it can still change.
  open(jobId, revision) {
    const row = find(this.db, jobId);
    if (!row || row.removedAt) throw fail('Unknown job', 404);
    if (this.settled(jobId)) throw fail('This print is already on someone’s account or closed, so this can’t change.', 409);
    if (row.revision !== revision) throw fail('This print changed. Refresh and try again.', 409);
    return row;
  }
  // Says who a print was for: a version of a request, a user, or nobody known.
  // Returns whether a request left the queue and which one it was taken for before.
  link(job, { to, request, version, user, reason, revision }, actor, userExists) {
    const why = readReason(reason);
    return this.step(() => {
      const row = this.open(job.id, revision);
      const next = { certainty: 'confirmed', origin: 'person' };
      if (to === 'request') {
        const asked = typeof request === 'string' && Number.isSafeInteger(version) && this.db.prepare(`SELECT r.owner_id AS ownerId FROM request_versions v
          JOIN print_requests r ON r.id = v.request_id WHERE v.request_id = ? AND v.version = ? AND v.decision = 'approved'`).get(request, version);
        if (!asked) throw fail('Choose an approved version of a request');
        Object.assign(next, { requestId: request, version, ownerId: asked.ownerId });
      } else if (to === 'user') {
        if (typeof user !== 'string' || !userExists(user)) throw fail('Choose a user');
        next.ownerId = user;
      } else if (to === 'external') next.certainty = 'external';
      else throw fail('Choose who the print was for');
      setLink(this.db, job.id, next, actor, why);
      const changed = next.requestId && (row.requestId !== next.requestId || row.version !== next.version);
      if (changed) this.requests.settled(next.requestId);
      const left = !!changed && this.dequeue(job.id, actor);
      this.auto(job);
      const previous = row.requestId || (row.certainty === 'suggested' ? row.candidates[0].requestId : null);
      return { left, previous: previous === next.requestId ? null : previous };
    });
  }
  // A request that turns out to be printed, or printing, has nothing to wait for.
  dequeue(jobId, actor) {
    const row = find(this.db, jobId);
    if (!row.requestId || !['printing', 'completed'].includes(row.outcome)) return false;
    const item = this.requests.get(row.requestId);
    if (!item?.queued || item.version !== row.version || this.requests.dispatching(item.id)) return false;
    return this.requests.leave(item.id, item.version, actor, 'printing');
  }
  // After the usage of a print was put on an account.
  assigned(jobId, actor) { return this.step(() => this.dequeue(jobId, actor)); }

  // A person settles the grams of each roll. Whatever differs from the hub's own
  // figure is marked by where it came from, and needs a reason.
  reconcile(job, { rolls, reason, revision }, actor) {
    if (!Array.isArray(rolls) || !rolls.length || rolls.length > 17 || new Set(rolls.map((entry) => entry?.roll)).size !== rolls.length)
      throw fail('Enter the weight of each roll once');
    return this.step(() => {
      const row = this.open(job.id, revision);
      if (!job.endedAt || !ENDED.includes(job.outcome)) throw fail('Only prints with a known outcome can be reconciled. Set the outcome first.', 409);
      if (row.certainty !== 'confirmed' && !(row.certainty === 'external' && row.decidedBy)) throw fail('First say who this print was for.', 409);
      const estimate = this.estimate(job);
      let adjusted = !!row.reconciledAt || estimate.issues.length > 0 || estimate.rolls.some((roll) => !rolls.some((entry) => entry?.roll === roll.roll));
      const saved = rolls.map((entry) => {
        const { roll, grams } = entry || {};
        if (typeof grams !== 'number' || !Number.isFinite(grams) || grams < 0 || grams > 100000) throw fail('Enter a weight from 0 to 100000 g');
        const value = round(grams);
        const known = estimate.rolls.find((item) => item.roll === roll);
        if (known && known.grams === value) return known;
        const option = estimate.options.find((item) => item.roll === roll) || known;
        if (!option && roll !== 'unknown') throw fail('This roll wasn’t recorded for the print');
        adjusted = true;
        const { rollId = null, spoolmanId = null, material = null, slots = [], telemetryGrams = null } = option || {};
        return { roll, rollId, spoolmanId, material, slots, grams: value, source: telemetryGrams === value ? 'telemetry' : 'manual' };
      });
      const why = adjusted ? readReason(reason) : String(reason ?? '').trim().slice(0, 500);
      const { options: _, ...before } = estimate;
      this.saveUsage(job.id, saved.map((roll) => (['manual', 'telemetry'].includes(roll.source) ? { reason: why, ...roll } : roll)), actor, why, before);
    });
  }

  // ---- What each user may see -------------------------------------------------------

  // For people who may already see the job. Requests keep their own rule: only the
  // person's own, unless they may see everyone's.
  summary(jobId, user) {
    const row = find(this.db, jobId);
    if (!row) return null;
    const mine = row.ownerId === user.id;
    const item = row.requestId && (can(user, 'requests:view', 'all') || (mine && can(user, 'requests:view'))) ? this.requests.get(row.requestId) : null;
    return {
      jobId, certainty: row.certainty, decided: !!row.decidedBy, mine, owner: this.person(row.ownerId),
      request: item && { id: item.id, title: item.title, version: row.version }, reconciled: !!row.reconciledAt,
    };
  }
  person(id) { return id ? this.name(id) || 'Former member' : null; }
  detail(job, user, people = []) {
    const row = find(this.db, job.id);
    if (!row) return null;
    const settled = this.settled(job.id);
    const links = can(user, 'history:manage'), reconciles = can(user, 'inventory:reconcile'), requests = links && can(user, 'requests:view', 'all');
    const reviews = links || reconciles;
    const { options, ...estimate } = this.estimate(job);
    const shown = row.reconciledAt ? { rolls: row.usage, unassigned: [], issues: [] } : estimate;
    return {
      ...this.summary(job.id, user), revision: row.revision, settled, outcome: row.outcome, startedAt: row.startedAt, endedAt: row.endedAt,
      ...shown,
      rolls: reviews ? shown.rolls : shown.rolls.map(({ reason: _, ...roll }) => roll),
      may: { link: links && !settled, requests: requests && !settled, reconcile: reconciles && !settled && !!row.endedAt && ENDED.includes(row.outcome) },
      ...(reviews ? {
        options, reconciledAt: row.reconciledAt, reconciledBy: this.person(row.reconciledBy),
        startedBy: this.person(this.db.prepare('SELECT actor_id AS id FROM print_dispatches WHERE id = ?').get(row.dispatchId)?.id),
        events: this.events(job.id).filter((event) => event.actorId).map(({ at, actorId, action, reason }) => ({ at, action, reason, by: this.person(actorId) })),
      } : {}),
      ...(links ? { people } : {}),
      ...(requests ? { candidates: row.candidates, requests: this.approved(row.candidates.map((entry) => entry.requestId)) } : {}),
    };
  }
  // Approved versions to choose from, `first` ones on top.
  approved(first) {
    return this.db.prepare(`SELECT v.request_id AS id, v.version, r.title, r.owner_id AS ownerId FROM request_versions v JOIN print_requests r ON r.id = v.request_id
      WHERE v.decision = 'approved' ORDER BY v.request_id IN (SELECT value FROM json_each(?)) DESC, v.decided_at DESC LIMIT 300`)
      .all(JSON.stringify(first)).map(({ ownerId, ...entry }) => ({ ...entry, owner: this.person(ownerId) }));
  }
}

function readReason(reason) {
  if (typeof reason !== 'string' || reason.trim().length < 3 || reason.length > 500) throw fail('Give a reason of 3 to 500 characters');
  return reason.trim();
}

// Replaces request_jobs, which kept a guess by file or name as if it were
// certain. Only links from a start here or made by a person stay confirmed; the
// job log fills in the rest at the next start. Never lowers a newer database.
const migration = (version) => `
  BEGIN IMMEDIATE;
  CREATE TABLE print_attempts (
    job_id TEXT PRIMARY KEY, printer_id TEXT, file_name TEXT, started_at INTEGER, ended_at INTEGER,
    outcome TEXT NOT NULL, outcome_by TEXT, dispatch_id TEXT,
    certainty TEXT NOT NULL CHECK(certainty IN ('confirmed', 'suggested', 'ambiguous', 'external')),
    origin TEXT CHECK(origin IN ('dispatch', 'person')),
    request_id TEXT REFERENCES print_requests(id), version INTEGER, owner_id TEXT, candidates TEXT NOT NULL DEFAULT '[]',
    decided_by TEXT, decided_at INTEGER, reconciled_at INTEGER, reconciled_by TEXT, usage TEXT,
    revision INTEGER NOT NULL DEFAULT 1, removed_at INTEGER,
    CHECK((certainty = 'confirmed') = (owner_id IS NOT NULL)),
    CHECK(request_id IS NULL OR (certainty = 'confirmed' AND version IS NOT NULL)),
    CHECK((reconciled_at IS NULL) = (usage IS NULL))
  );
  CREATE INDEX print_attempts_request ON print_attempts(request_id, version);
  CREATE INDEX print_attempts_owner ON print_attempts(owner_id);
  CREATE INDEX print_attempts_printer ON print_attempts(printer_id, outcome);
  CREATE TABLE print_attempt_events (
    seq INTEGER PRIMARY KEY, job_id TEXT NOT NULL REFERENCES print_attempts(job_id), at INTEGER NOT NULL,
    actor_id TEXT, action TEXT NOT NULL, detail TEXT NOT NULL, reason TEXT NOT NULL
  );
  CREATE INDEX print_attempt_events_job ON print_attempt_events(job_id, seq);
  INSERT INTO print_attempts (job_id, outcome, certainty, origin, request_id, version, owner_id, decided_by, decided_at, dispatch_id)
    SELECT a.job, 'unknown', 'confirmed', 'person', r.id, CASE WHEN r.id IS NULL THEN NULL ELSE a.version END, a.consumer,
      (SELECT actor FROM spool_usage u WHERE u.job = a.job ORDER BY created LIMIT 1), (SELECT MIN(created) FROM spool_usage u WHERE u.job = a.job),
      (SELECT d.id FROM print_dispatches d WHERE d.job_id = a.job)
    FROM spool_assignments a LEFT JOIN print_requests r ON r.id = a.request AND a.version IS NOT NULL;
  INSERT OR IGNORE INTO print_attempts (job_id, outcome, certainty, origin, request_id, version, owner_id, dispatch_id)
    SELECT d.job_id, 'unknown', CASE WHEN r.id IS NULL THEN 'external' ELSE 'confirmed' END, CASE WHEN r.id IS NULL THEN NULL ELSE 'dispatch' END,
      r.id, CASE WHEN r.id IS NULL THEN NULL ELSE d.request_version END, r.owner_id, d.id
    FROM print_dispatches d LEFT JOIN print_requests r ON r.id = d.request_id WHERE d.job_id IS NOT NULL;
  INSERT INTO print_attempts (job_id, outcome, certainty, candidates)
    SELECT j.job_id, j.outcome, 'suggested', json_array(json_object('requestId', j.request_id, 'version', j.version, 'match', 'before'))
    FROM request_jobs j JOIN print_requests r ON r.id = j.request_id WHERE true
    ON CONFLICT(job_id) DO UPDATE SET certainty = 'suggested', candidates = excluded.candidates WHERE certainty = 'external';
  INSERT INTO print_attempt_events (job_id, at, actor_id, action, detail, reason)
    SELECT job_id, CAST(strftime('%s', 'now') AS INTEGER) * 1000, NULL, 'migrated', '{}', '' FROM print_attempts;
  DROP TABLE request_jobs;
  PRAGMA user_version = ${version};
  COMMIT;`;

module.exports = { Attempts, linkDispatched, linkAssigned, migration };

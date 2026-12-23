const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ExpenseStore } = require('../lib/expenses');
const { PrintRequests } = require('../lib/print-requests');
const { Attempts, linkAssigned } = require('../lib/attempts');

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'attempts-'));
  const store = new ExpenseStore(dir);
  t.after(() => { store.db.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const requests = new PrintRequests(store.db, () => null);
  const spool = { spoolmanId: 7, localId: 'roll' };
  const lines = [1, 2].map((grams, slot) => ({ grams, slot, spool }));
  const attempts = new Attempts(store.db, {
    requests, assessment: { get: () => ({ available: true, lines, slots: [] }) },
    telemetry: { get: () => ({ candidates: [] }) }, debits: { list: () => [] },
  });
  const approve = (body, who = 'ana') => {
    const { id } = requests.create({ id: who, role: 'member' }, { title: 'Part', fileName: 'part.gcode', file: Buffer.from(body) });
    return requests.decide(id, { id: 'operator', role: 'admin' }, { decision: 'approved', reason: '', version: 1 });
  };
  const job = { id: 'j', printerId: 'p', file: 'part.gcode', outcome: 'printing', startedAt: 1, slotsKnown: true };
  return { job, attempts, approve, lines, db: store.db };
}

test('matching a filename only suggests candidates and known content excludes a different file', (t) => {
  const { attempts, approve, job } = setup(t);
  const first = approve('G1 X1'), second = approve('G1 X2');
  attempts.opened(job, { name: job.file });
  assert.equal(attempts.ofJob(job.id).certainty, 'ambiguous');
  assert.deepEqual(new Set(attempts.ofJob(job.id).candidates.map((r) => r.requestId)), new Set([first.id, second.id]));
  assert.equal(attempts.owner(job.id), null);
  assert.deepEqual(attempts.matching(null, [{ name: 'other.gcode', sha256: first.fileSha256 }]), [first.id]);
  assert.deepEqual(attempts.matching(null, [{ id: 'some-model', name: 'other.gcode' }]), []);
  assert.deepEqual(attempts.candidates(first.fileSha256, job.file), [{ requestId: first.id, version: 1, match: 'file' }]);
  attempts.opened({ ...job, id: 'external' }, { sha256: 'different', name: job.file });
  assert.equal(attempts.ofJob('external').certainty, 'external');
  const detail = attempts.detail(job, { role: 'member', id: 'other' });
  assert.equal(detail.candidates, undefined);
  assert.equal(detail.may.link, false);
});

test('duplicate completion and reopening preserve one attempt and combine colors on a roll', (t) => {
  const { attempts, job } = setup(t);
  attempts.opened(job);
  attempts.link(job, { to: 'user', user: 'ana', reason: 'Known owner', revision: 1 }, 'operator', () => true);
  const completed = { ...job, outcome: 'completed', endedAt: 2 };
  attempts.sync(completed);
  const before = attempts.events(job.id);
  assert.deepEqual(attempts.reconciled(job.id).rolls.map(({ slots, grams }) => ({ slots, grams })), [{ slots: [0, 1], grams: 3 }]);
  attempts.sync(completed);
  assert.deepEqual(attempts.events(job.id), before);
  attempts.sync(job);
  assert.equal(attempts.reconciled(job.id), null);
  assert.equal(attempts.activeOn('p').jobId, job.id);
  assert.equal(attempts.events(job.id).filter((e) => e.action === 'opened').length, 1);
});

for (const issue of ['weight', 'slot', 'failed', 'cancelled']) {
  test('no automatic reconciliation for ' + issue, (t) => {
    const { attempts, lines, job } = setup(t);
    attempts.opened(job);
    attempts.link(job, { to: 'user', user: 'ana', reason: 'Known owner', revision: 1 }, 'operator', () => true);
    if (issue === 'weight') lines[0].grams = null;
    if (issue === 'slot') lines[0].uncertain = true;
    const ended = { ...job, endedAt: 2, outcome: ['failed', 'cancelled'].includes(issue) ? issue : 'completed' };
    attempts.sync(ended);
    assert.equal(attempts.reconciled(job.id), null);
    if (ended.outcome === 'completed') assert.ok(attempts.estimate(ended).issues.includes(issue));
  });
}

test('migration preserves newer schema version and treats legacy guesses as suggestions', (t) => {
  const { db, approve } = setup(t);
  const request = approve('G1 X1');
  db.exec(`DROP TABLE print_attempt_events;
    DROP TABLE print_attempts;
    CREATE TABLE request_jobs(job_id TEXT, outcome TEXT, request_id TEXT, version INTEGER);
    PRAGMA user_version = 26;`);
  db.prepare('INSERT INTO request_jobs VALUES (?, ?, ?, ?)').run('legacy', 'completed', request.id, 1);
  db.exec(require('../lib/attempts').migration(26));
  assert.equal(db.prepare('PRAGMA user_version').get().user_version, 26);
  const row = db.prepare('SELECT * FROM print_attempts WHERE job_id = ?').get('legacy');
  assert.equal(row.owner_id, null);
  assert.equal(row.certainty, 'suggested');
  assert.equal(JSON.parse(row.candidates)[0].requestId, request.id);
});

test('a print two people asked for stays open until someone picks one, and the other request stays unprinted', (t) => {
  const { attempts, approve, job } = setup(t);
  const first = approve('G1 X1', 'ana'), second = approve('G1 X1', 'bia');
  const file = [{ name: job.file, sha256: first.fileSha256 }], both = [first.id, second.id].toSorted();
  attempts.opened(job, { sha256: first.fileSha256, name: job.file });
  attempts.sync({ ...job, outcome: 'completed', endedAt: 2 });
  assert.equal(attempts.ofJob(job.id).certainty, 'ambiguous');
  assert.equal(attempts.owner(job.id), null);
  assert.deepEqual(attempts.matching(job.id, file).toSorted(), both);
  linkAssigned(attempts.db, job.id, { consumer: first.ownerId, request: first.id, version: 1 }, 'admin');
  assert.equal(attempts.owner(job.id), 'ana');
  assert.deepEqual(attempts.matching('another print', file), [second.id]);
});

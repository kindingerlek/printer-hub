// Closes the cost of a print once, after its filament was reconciled: rolls with
// registered owners are charged from their reserves, and everything else at the
// prices approved with the request, owed to whoever paid for it. A person always
// confirms it. The closing and every charge are saved in one transaction.
const crypto = require('node:crypto');
const { composeFinal } = require('./cost-forecast');

const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const MAX_CENTS = 100000000;

class Closings {
  constructor(store, { attempts, costs, debits, name = () => null }) {
    Object.assign(this, { store, db: store.db, attempts, costs, debits, name });
  }
  get(jobId) {
    const row = this.db.prepare(`SELECT job_id AS jobId, attempt_revision AS revision, outcome, charged, consumer, other_cents AS otherCents, creditor,
      expense_id AS expenseId, reason, cost, closed_by AS closedBy, closed_at AS closedAt FROM attempt_closings WHERE job_id = ?`).get(jobId);
    return row ? { ...row, charged: !!row.charged, cost: JSON.parse(row.cost) } : null;
  }
  // What each roll of a print stands at: `stock` says whether Spoolman has it.
  rolls(jobId, rolls) {
    const debits = this.debits.list(jobId);
    const known = rolls.map((roll) => {
      const debit = roll.spoolmanId ? debits.find((entry) => entry.spoolId === roll.spoolmanId) : null;
      const shared = !!roll.spoolmanId && !!this.db.prepare('SELECT 1 FROM spool_reserves WHERE spool = ?').get(roll.spoolmanId);
      let stock = 'none';
      if (debit) stock = debit.status !== 'applied' ? (debit.status === 'prepared' ? 'missing' : 'uncertain') : debit.grams === roll.grams ? 'confirmed' : 'differs';
      else if (roll.spoolmanId && roll.grams > 0) stock = 'missing';
      return { roll: roll.roll, spoolmanId: roll.spoolmanId ?? null, rollId: roll.rollId ?? null, material: roll.material ?? null, grams: roll.grams, shared, stock };
    });
    // Taken off the stock, but not part of what was reconciled.
    for (const debit of debits)
      if (!known.some((roll) => roll.spoolmanId === debit.spoolId))
        known.push({ roll: `spool:${debit.spoolId}`, spoolmanId: debit.spoolId, rollId: null, material: null, grams: 0, shared: false, stock: 'differs' });
    return known;
  }
  // The cost as it stands, and what still keeps it from being closed.
  preview(jobId) {
    const row = this.attempts.ofJob(jobId);
    if (!row || row.removedAt) throw fail('Unknown job', 404);
    const closed = this.get(jobId);
    if (closed) return { closed: { ...closed, consumerName: this.person(closed.consumer), creditorName: this.person(closed.creditor), closedBy: this.person(closed.closedBy) }, blocks: [] };
    const usage = this.attempts.reconciled(jobId);
    const blocks = [];
    if (row.certainty !== 'confirmed') blocks.push('owner');
    if (!usage) blocks.push(this.attempts.settled(jobId) ? 'assigned' : 'usage');
    const rolls = usage ? this.rolls(jobId, usage.rolls) : [];
    if (rolls.some((roll) => roll.stock === 'uncertain')) blocks.push('uncertain');
    if (rolls.some((roll) => roll.stock === 'differs')) blocks.push('differs');
    if (rolls.some((roll) => roll.shared && roll.grams > 0 && roll.stock === 'missing')) blocks.push('missing');
    const approved = row.requestId ? this.costs.approved(row.requestId, row.version) : null;
    const cost = composeFinal({ approved, consumption: rolls.filter((roll) => roll.grams > 0), outcome: row.outcome });
    // Shared rolls follow what their owners paid, so only the rest is priced here.
    const others = cost.lines.filter((line) => line.kind === 'energy' || !rolls.some((roll) => roll.shared && roll.spoolmanId === line.roll.spoolmanId));
    const otherCents = others.every((line) => line.cents != null) ? others.reduce((sum, line) => sum + line.cents, 0) : null;
    return {
      closed: null, blocks, revision: row.revision, outcome: row.outcome, consumer: row.ownerId, consumerName: this.person(row.ownerId), rolls, cost, otherCents,
      // Charging a print that didn't complete, or an amount nobody approved, is a decision.
      decide: row.outcome !== 'completed',
    };
  }
  person(id) { return id ? this.name(id) || 'Former member' : null; }

  close(jobId, input, actor, isPartner) {
    const { charge, revision } = input;
    if (typeof charge !== 'boolean') throw fail('Choose whether to charge this print');
    const reason = String(input.reason ?? '').trim();
    if (reason.length > 500) throw fail('Give a reason of 3 to 500 characters');
    return this.store.atomic(() => {
      const now = this.preview(jobId);
      if (now.closed) {
        // Sending the same closing again changes nothing.
        const same = now.closed.charged === charge && (!charge || (now.closed.otherCents === input.otherCents && now.closed.creditor === (input.creditor ?? null)));
        if (same) return { created: false };
        throw fail('This print is already closed', 409);
      }
      if (now.revision !== revision) throw fail('This print changed. Refresh and try again.', 409);
      if (now.blocks.length) throw fail('This print isn’t ready to be closed yet', 409);
      let otherCents = 0, creditor = null, expenseId = null;
      if (charge) {
        otherCents = input.otherCents;
        if (!Number.isSafeInteger(otherCents) || otherCents < 0 || otherCents > MAX_CENTS) throw fail('Enter a valid amount in BRL');
        if (!isPartner(now.consumer)) throw fail('Only partners can be charged');
        if (otherCents) {
          creditor = input.creditor;
          if (typeof creditor !== 'string' || !isPartner(creditor)) throw fail('Choose who paid for the energy and material');
        }
      } else if (this.db.prepare('SELECT 1 FROM spool_usage WHERE job = ?').get(jobId)) throw fail('Part of this print was already charged', 409);
      if ((!charge || now.decide || otherCents !== now.otherCents) && reason.length < 3) throw fail('Give a reason of 3 to 500 characters');
      for (const roll of now.rolls)
        if (roll.shared && roll.grams > 0) this.store.spools.charge({ job: jobId, spool: roll.spoolmanId }, actor, isPartner, { free: !charge });
      if (otherCents)
        // Shown in each person's language: see `printed` in the expense history.
        expenseId = this.store.create({
          requestId: `attempt-closing-${crypto.createHash('sha256').update(jobId).digest('hex').slice(0, 40)}`,
          description: `Print: ${this.attempts.ofJob(jobId).fileName || jobId}`.slice(0, 200),
          totalCents: otherCents, paidBy: creditor, members: [{ id: now.consumer, weight: '1' }],
        }, actor, isPartner).expense.id;
      this.db.prepare(`INSERT INTO attempt_closings (job_id, attempt_revision, outcome, charged, consumer, other_cents, creditor, expense_id, reason, cost, closed_by, closed_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(jobId, now.revision, now.outcome, charge ? 1 : 0, now.consumer, otherCents, creditor, expenseId, reason, JSON.stringify({ ...now.cost, rolls: now.rolls }), actor, Date.now());
      return { created: true };
    });
  }
  // What the prints of a request ended up costing the person they were for.
  ofRequest(requestId) {
    return this.attempts.ofRequest(requestId).map(({ jobId, version, outcome }) => {
      const closed = this.get(jobId);
      if (!closed) return { version, outcome, state: 'pending' };
      if (!closed.charged) return { version, outcome, state: 'waived', at: closed.closedAt };
      const { cents, grams } = this.db.prepare(`SELECT COALESCE(SUM(CASE WHEN u.owner != a.consumer THEN u.cents ELSE 0 END), 0) AS cents,
        COALESCE(SUM(u.mg), 0) / 1000.0 AS grams FROM spool_usage u JOIN spool_assignments a USING(job) WHERE u.job = ?`).get(jobId);
      return { version, outcome, state: 'closed', at: closed.closedAt, sharedCents: cents, sharedGrams: grams, otherCents: closed.otherCents,
        forecastCents: closed.cost.forecastCents, reasons: closed.cost.reasons.map((entry) => entry.code) };
    });
  }
}

const migration = `
  BEGIN IMMEDIATE;
  CREATE TABLE attempt_closings (
    job_id TEXT PRIMARY KEY REFERENCES print_attempts(job_id), attempt_revision INTEGER NOT NULL, outcome TEXT NOT NULL,
    charged INTEGER NOT NULL CHECK(charged IN (0, 1)), consumer TEXT NOT NULL,
    other_cents INTEGER NOT NULL CHECK(other_cents >= 0), creditor TEXT, expense_id TEXT REFERENCES expenses(id),
    reason TEXT NOT NULL, cost TEXT NOT NULL, closed_by TEXT NOT NULL, closed_at INTEGER NOT NULL,
    CHECK((other_cents > 0) = (creditor IS NOT NULL)), CHECK((creditor IS NULL) = (expense_id IS NULL)),
    CHECK(charged = 1 OR other_cents = 0)
  );
  CREATE TRIGGER attempt_closings_kept BEFORE UPDATE ON attempt_closings
    BEGIN SELECT RAISE(ABORT, 'A closed print does not change'); END;
  PRAGMA user_version = 27;
  COMMIT;`;

module.exports = { Closings, migration };

const { splitExpense } = require('./expense-split');

const migration = `
  BEGIN IMMEDIATE;
  CREATE TABLE spool_reserves (
    spool INTEGER NOT NULL, owner TEXT NOT NULL, paid INTEGER NOT NULL,
    initial INTEGER NOT NULL, remaining INTEGER NOT NULL CHECK(remaining >= 0),
    actor TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(spool,owner)
  );
  CREATE TABLE spool_assignments (
    job TEXT PRIMARY KEY, consumer TEXT NOT NULL, request TEXT, version INTEGER
  );
  CREATE TABLE spool_usage (
    job TEXT NOT NULL REFERENCES spool_assignments(job), spool INTEGER NOT NULL,
    owner TEXT NOT NULL, mg INTEGER NOT NULL, cents INTEGER NOT NULL,
    actor TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(job,spool,owner),
    FOREIGN KEY(spool,owner) REFERENCES spool_reserves(spool,owner)
  );
  CREATE VIEW spool_charges AS SELECT u.*, a.consumer FROM spool_usage u
    JOIN spool_assignments a USING(job) WHERE a.consumer != u.owner AND u.cents > 0;
  PRAGMA user_version = 12;
  COMMIT;`;

function milligrams(grams) {
  const mg = Math.round(grams * 1000);
  if (!Number.isFinite(grams) || mg < 1 || mg > 100000000 || Math.abs(grams * 1000 - mg) > 1e-6)
    throw new Error('Enter a positive weight with up to three decimal places');
  return mg;
}

function allocate(rows, consumer, amount) {
  if (rows.reduce((sum, r) => sum + r.remaining, 0) < amount) throw new Error('Insufficient filament reserves');
  const used = new Map();
  const own = rows.find((r) => r.owner === consumer);
  if (own) {
    const take = Math.min(own.remaining, amount);
    used.set(consumer, take);
    amount -= take;
  }
  let available = rows.filter((r) => r !== own && r.remaining);
  while (amount) {
    const shares = splitExpense(
      amount,
      available.map((r) => ({ id: r.owner, weight: String(r.paidWeight ?? r.paid) }))
    );
    // Freeze only exhausted shares, then recompute the rest with the original weights.
    const capped = available.filter((r, i) => shares[i].cents > r.remaining);
    if (!capped.length) {
      for (const s of shares) used.set(s.id, s.cents);
      break;
    }
    for (const r of capped) {
      used.set(r.owner, r.remaining);
      amount -= r.remaining;
    }
    available = available.filter((r) => !used.has(r.owner));
  }
  return used;
}

class SpoolAccounts {
  constructor(db) {
    this.db = db;
  }

  save(input, actor, exists) {
    const { spool, job, owners, grams, request, version, consumer } = input;
    if (!Number.isSafeInteger(spool) || spool <= 0) throw new Error('Invalid spool ID');
    const valid = (id) => typeof id === 'string' && id && exists(id);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const rows = this.db
        .prepare(
          `SELECT r.*,b.mg baseMg,b.cents baseCents,b.weight
        FROM spool_reserves r LEFT JOIN reserve_basis b USING(spool,owner) WHERE r.spool=?`
        )
        .all(spool);
      if (rows.some((r) => r.weight != null)) for (const row of rows) row.paidWeight = row.weight ?? row.initial;
      const now = Date.now();
      if (input.action === 'register') {
        if (rows.length) throw new Error('Spool already registered');
        if (
          !Array.isArray(owners) ||
          !owners.length ||
          owners.some((o) => !valid(o?.id) || !Number.isSafeInteger(o.paid) || o.paid <= 0 || o.paid > 100000000)
        )
          throw new Error('Invalid owners or contributions');
        const shares = splitExpense(
          milligrams(grams),
          owners.map((o) => ({ id: o.id, weight: String(o.paid) }))
        );
        shares.forEach(({ id, cents: mg }, i) => {
          if (!mg) throw new Error('Reserve below one milligram');
          this.db
            .prepare('INSERT INTO spool_reserves VALUES (?,?,?,?,?,?,?)')
            .run(spool, id, owners[i].paid, mg, mg, actor, now);
        });
      } else if (input.action === 'close' && typeof job === 'string') {
        const debit = this.db
          .prepare("SELECT grams FROM spool_debits WHERE job_id=? AND spool_id=? AND status='applied'")
          .get(job, spool);
        if (!debit || !rows.length) throw new Error('A confirmed debit and registered spool are required');
        let assignment = this.db.prepare('SELECT * FROM spool_assignments WHERE job=?').get(job);
        if (!assignment) {
          const order =
            typeof request === 'string' &&
            Number.isSafeInteger(version) &&
            this.db
              .prepare("SELECT owner_id FROM print_requests WHERE id=? AND version=? AND status='approved'")
              .get(request, version);
          if (request != null ? !order || consumer != null : !valid(consumer))
            throw new Error('Select an approved request or a member for an external job');
          assignment = { consumer: order ? order.owner_id : consumer };
          this.db
            .prepare('INSERT INTO spool_assignments VALUES (?,?,?,?)')
            .run(job, assignment.consumer, request ?? null, order ? version : null);
        } else if (
          (consumer != null && consumer !== assignment.consumer) ||
          (request != null && (request !== assignment.request || version !== assignment.version))
        ) {
          throw new Error('Job already assigned');
        }
        if (!this.db.prepare('SELECT 1 FROM spool_usage WHERE job=? AND spool=?').get(job, spool)) {
          if (!valid(assignment.consumer) || rows.some(r=>r.remaining && !valid(r.owner))) throw new Error('Check partners and asset ownership');
          const used = allocate(rows, assignment.consumer, milligrams(debit.grams));
          for (const r of rows) {
            const mg = used.get(r.owner);
            if (!mg) continue;
            // Round cumulative costs so splitting a print cannot lose cents.
            const initial = r.baseMg ?? r.initial;
            const paid = r.baseCents ?? r.paid;
            const cost = (remaining) =>
              Number((2n * BigInt(initial - remaining) * BigInt(paid) + BigInt(initial)) / (2n * BigInt(initial)));
            const cents = cost(r.remaining - mg) - cost(r.remaining);
            this.db
              .prepare('UPDATE spool_reserves SET remaining=remaining-? WHERE spool=? AND owner=?')
              .run(mg, spool, r.owner);
            this.db
              .prepare('INSERT INTO spool_usage VALUES (?,?,?,?,?,?,?)')
              .run(job, spool, r.owner, mg, cents, actor, now);
          }
        }
      } else throw new Error('Invalid spool action');
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  // Jobs confirmed as printed for this user.
  jobsOf(user) {
    return new Set(this.db.prepare('SELECT job FROM spool_assignments WHERE consumer=?').all(user).map((r) => r.job));
  }

  report(viewer, name) {
    const reserves = this.db
      .prepare(
        'SELECT spool,owner,paid,initial,remaining,COALESCE(weight,initial) capacity FROM spool_reserves LEFT JOIN reserve_basis USING(spool,owner) WHERE ? IS NULL OR owner=? ORDER BY spool,owner'
      )
      .all(viewer, viewer);
    const usage = this.db
      .prepare(
        `SELECT job,spool,owner,consumer,mg,cents,created,request,version FROM spool_usage JOIN spool_assignments USING(job)
      WHERE ? IS NULL OR consumer=? OR owner=? ORDER BY created DESC,job,spool,owner`
      )
      .all(viewer, viewer, viewer);
    for (const r of [...reserves, ...usage]) {
      r.ownerName = name(r.owner);
      if (r.consumer) r.consumerName = name(r.consumer);
      if (viewer && r.consumer !== viewer) delete r.request;
    }
    const totals = this.db
      .prepare(
        `SELECT spool,consumer,sum(mg) mg,sum(cents) cents FROM spool_usage JOIN spool_assignments USING(job)
      WHERE ? IS NULL OR consumer=? GROUP BY spool,consumer ORDER BY spool,consumer`
      )
      .all(viewer, viewer);
    for (const r of totals) r.consumerName = name(r.consumer);
    const pending = viewer
      ? []
      : this.db
          .prepare(
            `SELECT job_id job,spool_id spool,grams,consumer FROM spool_debits
      LEFT JOIN spool_assignments ON job=job_id WHERE status='applied'
      AND EXISTS (SELECT 1 FROM spool_reserves WHERE spool=spool_id)
      AND NOT EXISTS (SELECT 1 FROM spool_usage WHERE job=job_id AND spool=spool_id) ORDER BY updated_at,job_id,spool_id`
          )
          .all();
    for (const r of pending) if (r.consumer) r.consumerName = name(r.consumer);
    const requests = viewer
      ? []
      : this.db
          .prepare(
            "SELECT id,title,version,owner_id FROM print_requests WHERE status='approved' ORDER BY created_at DESC"
          )
          .all();
    for (const r of requests) r.ownerName = name(r.owner_id);
    return { reserves, usage, totals, pending, requests };
  }
}

module.exports = { SpoolAccounts, migration };

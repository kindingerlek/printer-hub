const { linkAssigned } = require('./attempts');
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

function residualCost(row) {
  if (!row.remaining) return 0;
  const mg = BigInt(row.baseMg ?? row.initial);
  const cents = BigInt(row.baseCents ?? row.paid);
  return Number(cents - (2n * (mg - BigInt(row.remaining)) * cents + mg) / (2n * mg));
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

  // The reserves of a roll, with the basis its cost is worked out from.
  reserves(spool) {
    const rows = this.db
      .prepare(
        `SELECT r.*,b.mg baseMg,b.cents baseCents,b.weight
      FROM spool_reserves r LEFT JOIN reserve_basis b USING(spool,owner) WHERE r.spool=? ORDER BY r.owner`
      )
      .all(spool);
    if (rows.some((r) => r.weight != null)) for (const row of rows) row.paidWeight = row.weight ?? row.initial;
    return rows;
  }

  // Charges the confirmed usage of a roll to whoever the print was for, once.
  // Runs inside the caller's transaction. Without a request or member, it's the
  // person already confirmed for the print. With `free` nobody owes anything: the
  // filament still leaves the reserves, shared between all the owners.
  charge({ spool, job, request, version, consumer }, actor, exists, { rows = this.reserves(spool), free = false } = {}) {
    const valid = (id) => typeof id === 'string' && id && exists(id);
    const now = Date.now();
    const known =
      request == null &&
      consumer == null &&
      this.db
        .prepare("SELECT owner_id, request_id, version FROM print_attempts WHERE job_id=? AND certainty='confirmed'")
        .get(job);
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
      if (!known && (request != null ? !order || consumer != null : !valid(consumer)))
        throw new Error('Select an approved request or a member for an external job');
      assignment = { consumer: known ? known.owner_id : order ? order.owner_id : consumer };
      if (known?.request_id) ({ request_id: request, version } = known);
      this.db
        .prepare('INSERT INTO spool_assignments VALUES (?,?,?,?)')
        .run(job, assignment.consumer, request ?? null, request ? version : null);
      linkAssigned(this.db, job, { consumer: assignment.consumer, request, version }, actor);
    } else if (
      (consumer != null && consumer !== assignment.consumer) ||
      (request != null && (request !== assignment.request || version !== assignment.version))
    ) {
      throw new Error('Job already assigned');
    }
    if (!this.db.prepare('SELECT 1 FROM spool_usage WHERE job=? AND spool=?').get(job, spool)) {
      if ((!free && !valid(assignment.consumer)) || rows.some((r) => r.remaining && !valid(r.owner)))
        throw new Error('Check partners and asset ownership');
      const used = allocate(rows, free ? null : assignment.consumer, milligrams(debit.grams));
      for (const r of rows) {
        const mg = used.get(r.owner);
        if (!mg) continue;
        // Round cumulative costs so splitting a print cannot lose cents.
        const initial = r.baseMg ?? r.initial;
        const paid = r.baseCents ?? r.paid;
        const cost = (remaining) =>
          Number((2n * BigInt(initial - remaining) * BigInt(paid) + BigInt(initial)) / (2n * BigInt(initial)));
        const cents = free ? 0 : cost(r.remaining - mg) - cost(r.remaining);
        this.db
          .prepare('UPDATE spool_reserves SET remaining=remaining-? WHERE spool=? AND owner=?')
          .run(mg, spool, r.owner);
        this.db
          .prepare('INSERT INTO spool_usage VALUES (?,?,?,?,?,?,?)')
          .run(job, spool, r.owner, mg, cents, actor, now);
      }
    }
  }

  save(input, actor, exists) {
    const { spool, job, grams } = input;
    if (!Number.isSafeInteger(spool) || spool <= 0) throw new Error('Invalid spool ID');
    const valid = (id) => typeof id === 'string' && id && exists(id);
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const rows = this.reserves(spool);
      const now = Date.now();
      if (input.action === 'register' || input.action === 'contribute') {
        const adding = input.action === 'contribute';
        if (!adding && rows.length) throw new Error('Spool already registered');
        if (adding && !rows.length) throw new Error('Refresh the spool and try again');
        const byShares = input.mode === 'shares';
        const { owners, totalCents = 0 } = input;
        if (
          (input.mode != null && !byShares && input.mode !== 'nominal') ||
          !Array.isArray(owners) ||
          !owners.length ||
          owners.some((o) => !valid(o?.id)) ||
          (byShares && (!Number.isSafeInteger(totalCents) || totalCents < 0 || totalCents > 100000000)) ||
          (!byShares && owners.some((o) => !Number.isSafeInteger(o.paid) || o.paid <= 0 || o.paid > 100000000))
        )
          throw new Error('Invalid owners or contributions');
        const weights = owners.map((o) => ({ id: o.id, weight: byShares ? o.weight : String(o.paid) }));
        const costs = byShares
          ? splitExpense(totalCents, weights)
          : splitExpense(
              owners.reduce((sum, o) => sum + o.paid, 0),
              weights
            );
        const entries = costs.map(({ id, cents }, i) => ({ id, paid: cents, weight: weights[i].weight }));
        const revision = this.db
          .prepare('SELECT COALESCE(MAX(revision),0) n FROM spool_contributions WHERE spool=?')
          .get(spool).n;
        if (adding && revision !== input.revision) throw new Error('Refresh the spool and try again');
        const mg = adding ? rows.reduce((sum, r) => sum + r.remaining, 0) : milligrams(grams);
        if (!mg) throw new Error('Insufficient filament reserves');
        if (
          adding &&
          this.db
            .prepare(
              `SELECT 1 FROM spool_debits d WHERE spool_id=? AND status='applied'
          AND NOT EXISTS (SELECT 1 FROM spool_usage u WHERE u.spool=d.spool_id AND u.job=d.job_id)`
            )
            .get(spool)
        )
          throw new Error('Confirm pending usage before adding contributions');
        const previous = new Map(rows.map((r) => [r.owner, r]));
        const balances = new Map(rows.map((r) => [r.owner, residualCost(r)]));
        const remainingCost = [...balances.values()].reduce((sum, c) => sum + c, 0);
        const basis = !adding ? 0 : byShares ? input.existingShares : remainingCost || input.existingCents;
        if (adding && (!Number.isFinite(basis) || basis <= 0 || basis > 1e12))
          throw new Error('Enter the value of the existing reserves');
        // Scale the existing ownership by its remaining mass, then add only the new stakes.
        const units = new Map();
        const scale = byShares ? 1000 : 1;
        for (const r of rows)
          if (r.remaining) units.set(r.owner, BigInt(r.remaining) * BigInt(Math.round(basis * scale)));
        for (const o of entries) {
          balances.set(o.id, (balances.get(o.id) ?? 0) + o.paid);
          if (!adding) continue;
          const weight = Math.round(Number(o.weight) * scale);
          if (!Number.isSafeInteger(weight) || weight <= 0 || weight > 1e12)
            throw new Error('Invalid owners or contributions');
          units.set(o.id, (units.get(o.id) ?? 0n) + BigInt(mg) * BigInt(weight));
        }
        const allocation = adding
          ? splitExpense(
              mg,
              [...units].map(([id, weight]) => {
                // A common decimal scale keeps large integer products within splitExpense's digit limit.
                const digits = String(weight).padStart(10, '0');
                return { id, weight: digits.slice(0, -9) + '.' + digits.slice(-9) };
              })
            )
          : splitExpense(mg, weights);
        const additions = new Map(entries.map((o) => [o.id, o.paid]));
        const preview = allocation.map(({ id, cents: remaining }) => {
          if (!remaining) throw new Error('Reserve below one milligram');
          const row = previous.get(id);
          return { id, remaining, paid: (row?.paid ?? 0) + (additions.get(id) ?? 0), basis: balances.get(id) };
        });
        if (input.preview === true) {
          this.db.exec('ROLLBACK');
          return { preview };
        }
        if (adding && JSON.stringify(input.expected) !== JSON.stringify(preview))
          throw new Error('Refresh the spool and try again');
        for (const entry of preview) {
          const { id, remaining, paid } = entry;
          const row = previous.get(id);
          const used = row ? (row.weight ?? row.initial) - row.remaining : 0;
          this.db
            .prepare(
              `INSERT INTO spool_reserves VALUES (?,?,?,?,?,?,?)
            ON CONFLICT(spool,owner) DO UPDATE SET paid=excluded.paid,remaining=excluded.remaining`
            )
            .run(spool, id, paid, remaining, remaining, actor, now);
          if (adding || byShares)
            this.db
              .prepare('INSERT OR REPLACE INTO reserve_basis VALUES (?,?,?,?,?)')
              .run(spool, id, remaining, entry.basis, remaining + used);
        }
        const shares = byShares
          ? Number((basis + entries.reduce((sum, o) => sum + Number(o.weight), 0)).toFixed(3))
          : null;
        this.db
          .prepare('INSERT INTO spool_contributions VALUES (?,?,?,?,?,?,?)')
          .run(spool, revision + 1, actor, now, byShares ? 'shares' : 'nominal', shares, JSON.stringify(entries));
      } else if (input.action === 'close' && typeof job === 'string') {
        this.charge(input, actor, exists, { rows });
      } else throw new Error('Invalid spool action');
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  // The spools someone holds a reserve in or printed with. Without a viewer, all of them.
  spoolIds(viewer) {
    return new Set(
      this.db
        .prepare(
          `SELECT spool FROM spool_reserves WHERE ? IS NULL OR owner=?
          UNION SELECT spool FROM spool_usage JOIN spool_assignments USING(job) WHERE ? IS NULL OR consumer=?`
        )
        .all(viewer, viewer, viewer, viewer)
        .map((r) => r.spool)
    );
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
            `SELECT d.job_id job,spool_id spool,grams,COALESCE(consumer,p.owner_id) consumer,COALESCE(request,p.request_id) request FROM spool_debits d
      LEFT JOIN spool_assignments ON job=d.job_id LEFT JOIN print_attempts p ON p.job_id=d.job_id AND p.certainty='confirmed' WHERE status='applied'
      AND EXISTS (SELECT 1 FROM spool_reserves WHERE spool=spool_id)
      AND NOT EXISTS (SELECT 1 FROM spool_usage u WHERE u.job=d.job_id AND u.spool=spool_id) ORDER BY updated_at,d.job_id,spool_id`
          )
          .all();
    for (const r of pending) if (r.consumer) r.consumerName = name(r.consumer);
    const requests = viewer
      ? []
      : this.db
          .prepare(
            "SELECT id,title,version,owner_id,file_name fileName,created_at created FROM print_requests WHERE status='approved' ORDER BY created_at DESC"
          )
          .all();
    for (const r of requests) r.ownerName = name(r.owner_id);
    const result = { reserves, usage, totals, pending, requests };
    if (!viewer) {
      const summaries = new Map();
      for (const row of this.db
        .prepare(
          `SELECT r.*,b.mg baseMg,b.cents baseCents, c.revision,c.shares
        FROM spool_reserves r LEFT JOIN reserve_basis b USING(spool,owner)
        LEFT JOIN spool_contributions c ON c.spool=r.spool AND c.revision=(
          SELECT MAX(revision) FROM spool_contributions WHERE spool=r.spool)`
        )
        .all()) {
        if (!summaries.has(row.spool))
          summaries.set(row.spool, { spool: row.spool, revision: row.revision ?? 0, shares: row.shares, cents: 0 });
        summaries.get(row.spool).cents += residualCost(row);
      }
      result.contributions = [...summaries.values()];
    }
    return result;
  }
}

// What identifies a roll, without its price, buyers, location or notes.
const spoolOutline = ({ id, archived, initial_weight, remaining_weight, filament: f = {} }) => ({
  id,
  initial_weight,
  remaining_weight,
  archived: !!archived,
  filament: {
    id: f.id,
    name: f.name,
    material: f.material,
    color_hex: f.color_hex,
    weight: f.weight,
    vendor: f.vendor && { id: f.vendor.id, name: f.vendor.name },
  },
});

module.exports = { SpoolAccounts, migration, spoolOutline };

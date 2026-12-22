const { randomUUID } = require('node:crypto');

const migration = `
 BEGIN IMMEDIATE;
 CREATE TABLE asset_transfers(
   seq INTEGER PRIMARY KEY, id TEXT UNIQUE NOT NULL, actor TEXT NOT NULL, created INTEGER NOT NULL,
   effective TEXT NOT NULL, kind TEXT NOT NULL, asset TEXT NOT NULL, label TEXT NOT NULL,
   seller TEXT NOT NULL, buyer TEXT NOT NULL, quantity INTEGER NOT NULL, revision INTEGER NOT NULL,
   mode TEXT NOT NULL, cents INTEGER NOT NULL, terms TEXT NOT NULL, snapshot TEXT NOT NULL
 );
 CREATE INDEX transfers_by_asset ON asset_transfers(kind,asset,seq);
 CREATE TABLE asset_installments(
   transfer TEXT NOT NULL REFERENCES asset_transfers(id), number INTEGER NOT NULL, due TEXT NOT NULL,
   cents INTEGER NOT NULL CHECK(cents>0), PRIMARY KEY(transfer,number)
 );
 CREATE TABLE installment_payments(
   transfer TEXT NOT NULL, number INTEGER NOT NULL, entry TEXT PRIMARY KEY REFERENCES financial_entries(id),
   FOREIGN KEY(transfer,number) REFERENCES asset_installments(transfer,number)
 );
 CREATE VIEW installment_status AS
 SELECT i.*,p.entry,p.paidAt FROM asset_installments i LEFT JOIN (
   SELECT l.*,f.created_at paidAt FROM installment_payments l JOIN financial_entries f ON f.id=l.entry
   WHERE NOT EXISTS(SELECT 1 FROM financial_entries r WHERE r.original_id=f.id||':'||f.user_id AND r.kind='reversal')
 ) p ON p.transfer=i.transfer AND p.number=i.number;
 CREATE TABLE reserve_basis(
   spool INTEGER NOT NULL,owner TEXT NOT NULL,mg INTEGER NOT NULL,cents INTEGER NOT NULL,weight INTEGER NOT NULL,
   PRIMARY KEY(spool,owner),FOREIGN KEY(spool,owner) REFERENCES spool_reserves(spool,owner)
 );
 PRAGMA user_version=14;
 COMMIT;`;

function validDate(s) {
  return (
    typeof s === 'string' &&
    /^\d{4}-\d\d-\d\d$/.test(s) &&
    Number.isFinite(Date.parse(s)) &&
    new Date(s).toISOString().slice(0, 10) === s
  );
}
function monthAfter(date, n) {
  const d = new Date(date);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n + 1, 0);
  d.setUTCDate(Math.min(day, d.getUTCDate()));
  return d.toISOString().slice(0, 10);
}
function conflict() {
  throw Object.assign(new Error('Ownership changed. Refresh and try again.'), { status: 409 });
}

// Transfer basis points of the seller's stake, keeping unrelated shares exact.
function moveShares(owners, seller, buyer, quantity) {
  if (quantity > 10000) throw new Error('Invalid transfer quantity');
  const weights = new Map(
    owners.map(({ id, weight }) => {
      const [whole, fraction = ''] = weight.split('.');
      return [id, BigInt(whole + fraction.padEnd(9, '0'))];
    })
  );
  if (!weights.has(seller)) conflict();
  const moved = weights.get(seller) * BigInt(quantity);
  for (const [id, w] of weights) weights.set(id, w * 10000n);
  weights.set(seller, weights.get(seller) - moved);
  weights.set(buyer, (weights.get(buyer) || 0n) + moved);
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  const factor = [...weights.values()].reduce(gcd);
  return [...weights].filter(([, w]) => w).map(([id, w]) => ({ id, weight: String(w / factor) }));
}

class AssetTransfers {
  constructor(store) {
    this.store = store;
    this.db = store.db;
  }

  moveReserve(spool, seller, buyer, quantity, actor, revision) {
    const previous = this.db
      .prepare("SELECT count(*) n FROM asset_transfers WHERE kind='spool' AND asset=?")
      .get(String(spool)).n;
    if (previous !== revision) conflict();
    if (
      this.db
        .prepare(
          `SELECT 1 FROM spool_debits d WHERE spool_id=? AND NOT EXISTS
      (SELECT 1 FROM spool_usage u WHERE u.spool=d.spool_id AND u.job=d.job_id)`
        )
        .get(spool)
    )
      throw new Error('Close outstanding spool debits before transferring');
    const rows = this.db
      .prepare(
        `SELECT r.*,COALESCE(b.weight,r.initial) weight,
      COALESCE(b.mg,r.initial) baseMg,COALESCE(b.cents,r.paid) baseCents
      FROM spool_reserves r LEFT JOIN reserve_basis b USING(spool,owner) WHERE spool=?`
      )
      .all(spool);
    const from = rows.find((r) => r.owner === seller);
    if (!from || quantity > from.remaining) throw new Error('Insufficient filament reserves');
    let to = rows.find((r) => r.owner === buyer);
    if (!to) {
      this.db.prepare('INSERT INTO spool_reserves VALUES (?,?,0,0,0,?,?)').run(spool, buyer, actor, Date.now());
      to = { owner: buyer, weight: 0, remaining: 0, baseMg: 0, baseCents: 0 };
      rows.push(to);
    }
    // Carry the original unconsumed cost, independently of the negotiated price.
    const residual = (r) =>
      r.baseMg
        ? r.baseCents -
          Number(
            (2n * BigInt(r.baseMg - r.remaining) * BigInt(r.baseCents) + BigInt(r.baseMg)) / (2n * BigInt(r.baseMg))
          )
        : 0;
    const value = Number(
      (2n * BigInt(residual(from)) * BigInt(quantity) + BigInt(from.remaining)) / (2n * BigInt(from.remaining))
    );
    for (const [r, sign] of [
      [from, -1],
      [to, 1],
    ]) {
      const remaining = r.remaining + sign * quantity;
      this.db
        .prepare('INSERT OR REPLACE INTO reserve_basis VALUES (?,?,?,?,?)')
        .run(spool, r.owner, remaining, residual(r) + sign * value, r.weight + sign * quantity);
      this.db.prepare('UPDATE spool_reserves SET remaining=? WHERE spool=? AND owner=?').run(remaining, spool, r.owner);
      r.remaining = remaining;
    }
    return rows.map((r) => ({ id: r.owner, mg: r.remaining }));
  }

  pay(id, number, actor) {
    if (typeof id !== 'string' || !Number.isSafeInteger(number)) throw new Error('Invalid installment');
    const row = this.db
      .prepare(
        `SELECT i.*,t.buyer,t.seller,t.label FROM installment_status i JOIN asset_transfers t ON t.id=i.transfer
      WHERE transfer=? AND number=?`
      )
      .get(id, number);
    if (!row) throw new Error('Invalid installment');
    if (row.entry) return;
    const entry = randomUUID();
    this.db
      .prepare(
        `INSERT INTO financial_entries(id,request_id,user_id,kind,cents,description,created_at,created_by,recipient_id)
      VALUES (?,?,?,'payment',?,?,?,?,?)`
      )
      .run(entry, randomUUID(), row.buyer, -row.cents, row.label + ' · #' + number, Date.now(), actor, row.seller);
    this.db.prepare('INSERT INTO installment_payments VALUES (?,?,?)').run(id, number, entry);
  }

  // The entry that paid an installment.
  payment(id, number) {
    return this.db.prepare('SELECT entry FROM installment_status WHERE transfer=? AND number=?').get(id, number)?.entry;
  }

  save(input, actor, exists, printerName) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if (input.action === 'pay') this.pay(input.id, input.number, actor);
      else if (input.action === 'transfer') this.create(input, actor, exists, printerName);
      else throw new Error('Invalid transfer');
      this.db.exec('COMMIT');
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  create(input, actor, exists, printerName) {
    const {
      id,
      kind,
      asset,
      seller,
      buyer,
      quantity,
      revision,
      effective,
      mode,
      cents,
      count = 1,
      firstDue = effective,
    } = input;
    if (
      typeof id !== 'string' ||
      !/^[a-zA-Z0-9_-]{16,100}$/.test(id) ||
      !['printer', 'spool'].includes(kind) ||
      typeof asset !== 'string' ||
      !asset ||
      !['gift', 'transfer', 'paid', 'pending', 'installments'].includes(mode) ||
      !Number.isSafeInteger(revision) ||
      revision < 0
    )
      throw new Error('Invalid transfer');
    const terms = JSON.stringify([
      actor,
      kind,
      asset,
      seller,
      buyer,
      quantity,
      revision,
      effective,
      mode,
      cents,
      count,
      firstDue,
    ]);
    const prior = this.db.prepare('SELECT terms FROM asset_transfers WHERE id=?').get(id);
    if (prior) {
      if (prior.terms !== terms) conflict();
      return;
    }
    if (seller === buyer || ![seller, buyer].every((u) => typeof u === 'string' && u && exists(u)))
      throw new Error('Choose two different members');
    if (!Number.isSafeInteger(quantity) || quantity <= 0) throw new Error('Invalid transfer quantity');
    const today = new Date().toLocaleDateString('sv-SE');
    const last = this.db
      .prepare('SELECT effective FROM asset_transfers WHERE kind=? AND asset=? ORDER BY seq DESC LIMIT 1')
      .get(kind, asset);
    if (
      !validDate(effective) ||
      effective > today ||
      effective < (last?.effective || '') ||
      !validDate(firstDue) ||
      firstDue < effective
    )
      throw new Error('Check the effective and due dates');
    const free = mode === 'gift' || mode === 'transfer';
    if (
      !Number.isSafeInteger(cents) ||
      (free ? cents !== 0 : cents <= 0) ||
      !Number.isSafeInteger(count) ||
      (mode === 'installments' ? count < 2 || count > 120 || count > cents : count !== 1) ||
      (mode !== 'installments' && firstDue !== effective)
    )
      throw new Error('Invalid payment terms');
    let snapshot, label;
    if (kind === 'printer') {
      label = printerName(asset);
      const current = this.store.assets.current(asset);
      if (!label || current.revision !== revision) conflict();
      snapshot = moveShares(current.owners, seller, buyer, quantity);
      this.store.assets.setOwners({ printer: asset, revision, owners: snapshot }, actor, exists);
    } else {
      if (!/^[1-9]\d*$/.test(asset) || !Number.isSafeInteger(Number(asset))) throw new Error('Invalid spool ID');
      label = '#' + asset;
      snapshot = this.moveReserve(Number(asset), seller, buyer, quantity, actor, revision);
    }
    this.db
      .prepare(
        `INSERT INTO asset_transfers(id,actor,created,effective,kind,asset,label,seller,buyer,quantity,revision,mode,cents,terms,snapshot)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
      )
      .run(
        id,
        actor,
        Date.now(),
        effective,
        kind,
        asset,
        label,
        seller,
        buyer,
        quantity,
        revision + 1,
        mode,
        cents,
        terms,
        JSON.stringify(snapshot)
      );
    if (!free) {
      for (let n = 0; n < count; n++) {
        this.db
          .prepare('INSERT INTO asset_installments VALUES (?,?,?,?)')
          .run(id, n + 1, monthAfter(firstDue, n), Math.floor(cents / count) + (n < cents % count ? 1 : 0));
      }
      if (mode === 'paid') this.pay(id, 1, actor);
    }
  }

  events(viewer, name, ids = null) {
    const events = this.db
      .prepare(
        `SELECT seq,id,actor,created,effective,kind,asset,label,seller,buyer,quantity,revision,mode,cents,snapshot FROM asset_transfers
      WHERE (? IS NULL OR seller=? OR buyer=?)
        AND (? IS NULL OR id IN (SELECT value FROM json_each(?))) ORDER BY seq DESC`
      )
      .all(viewer, viewer, viewer, ids === null ? null : 1, JSON.stringify(ids));
    const schedule = this.db.prepare(
      'SELECT number,due,cents,paidAt,entry FROM installment_status WHERE transfer=? ORDER BY number'
    );
    for (const e of events) {
      e.sellerName = name(e.seller);
      e.buyerName = name(e.buyer);
      e.actorName = name(e.actor);
      const snapshot = JSON.parse(e.snapshot);
      const weight = snapshot.reduce((sum, o) => sum + Number(o.weight || 0), 0);
      e.snapshot = snapshot
        .map((o) => (weight ? { ...o, percent: (100 * Number(o.weight)) / weight } : o))
        .filter((o) => !viewer || [e.seller, e.buyer].includes(o.id))
        .map((o) => ({ ...o, username: name(o.id) }));
      e.installments = schedule.all(e.id);
    }
    return events;
  }
  report(viewer, name) {
    const events = this.events(viewer, name);
    const history = viewer
      ? []
      : this.db
          .prepare('SELECT * FROM printer_ownership ORDER BY created DESC,revision DESC')
          .all()
          .map((r) => ({
            ...r,
            actorName: name(r.actor),
            owners: JSON.parse(r.owners).map((o) => ({ ...o, username: name(o.id) })),
          }));
    return { events, history, today: new Date().toLocaleDateString('sv-SE') };
  }
}
module.exports = { migration, AssetTransfers };

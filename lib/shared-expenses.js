const { randomUUID } = require('node:crypto');
const { splitExpense, sameAllocation } = require('./expense-split');

const migration = `
BEGIN IMMEDIATE;
CREATE TABLE expense_categories(id TEXT PRIMARY KEY,name TEXT NOT NULL,scopes TEXT NOT NULL,removed INTEGER);
INSERT INTO expense_categories VALUES
 ('preventive','Preventive maintenance','[]',NULL),
 ('maintenance','Repairs','[]',NULL),
 ('part','Spare parts','[]',NULL),
 ('upgrade','Upgrades','[]',NULL),
 ('consumables','Consumables','[]',NULL),
 ('energy','Electricity','[]',NULL),
 ('tools','Tools','[]',NULL),
 ('shipping','Shipping','[]',NULL),
 ('services','Outside services','[]',NULL),
 ('other','Other','[]',NULL);
CREATE TABLE expense_context(
 expense TEXT PRIMARY KEY REFERENCES expenses(id),category_id TEXT NOT NULL REFERENCES expense_categories(id),
 category TEXT NOT NULL,kind TEXT NOT NULL,asset TEXT,label TEXT,revision INTEGER,
 criterion TEXT NOT NULL,suggested TEXT NOT NULL,reason TEXT NOT NULL,fingerprint TEXT NOT NULL
);
CREATE INDEX expense_context_asset ON expense_context(kind,asset);
CREATE VIEW asset_costs AS
 SELECT p.expense,'printer' kind,p.printer asset,p.name label,p.category,p.revision FROM printer_costs p
 UNION ALL SELECT expense,kind,asset,label,category,revision FROM expense_context WHERE kind!='none';
PRAGMA user_version=15;
COMMIT;`;

class SharedExpenses {
  constructor(store) {
    this.store = store;
    this.db = store.db;
  }
  categories() {
    return this.db
      .prepare('SELECT id,name,scopes FROM expense_categories WHERE removed IS NULL ORDER BY rowid')
      .all()
      .map((c) => ({ ...c, scopes: JSON.parse(c.scopes) }));
  }
  category({ action, id, name, scopes }) {
    if (action === 'remove' && typeof id === 'string') {
      this.db.prepare('UPDATE expense_categories SET removed=? WHERE id=? AND removed IS NULL').run(Date.now(), id);
      return;
    }
    if (
      action !== 'create' ||
      typeof name !== 'string' ||
      !name.trim() ||
      name.length > 80 ||
      !Array.isArray(scopes) ||
      scopes.some((s) => !['printer', 'spool', 'none'].includes(s))
    )
      throw new Error('Invalid category');
    name = name.trim().normalize();
    if (this.categories().some((c) => c.name.toLowerCase() === name.toLowerCase()))
      throw new Error('Category already exists');
    const result = { id: randomUUID(), name, scopes: [...new Set(scopes)] };
    this.db
      .prepare('INSERT INTO expense_categories VALUES(?,?,?,NULL)')
      .run(result.id, name, JSON.stringify(result.scopes));
    return result;
  }
  hasAssets(id) {
    return !!this.db
      .prepare(
        `SELECT 1 FROM spool_reserves WHERE owner=? AND remaining>0
  UNION ALL SELECT 1 FROM printer_ownership p,json_each(p.owners) o WHERE json_extract(o.value,'$.id')=?
    AND p.revision=(SELECT max(revision) FROM printer_ownership WHERE printer=p.printer) LIMIT 1`
      )
      .get(id, id);
  }
  options(partners, printers) {
    const assets = printers.map(({ id, name }) => {
      const { revision, owners } = this.store.assets.current(id);
      return { kind: 'printer', id, label: name, revision, ownership: owners };
    });
    const spools = new Map();
    for (const r of this.db
      .prepare(
        `SELECT spool,owner,remaining,COALESCE(weight,initial) capacity FROM spool_reserves
    LEFT JOIN reserve_basis USING(spool,owner) ORDER BY spool,owner`
      )
      .iterate()) {
      const id = String(r.spool);
      if (!spools.has(id)) spools.set(id, { kind: 'spool', id, label: '#' + id, ownership: [], remaining: [] });
      const spool = spools.get(id);
      if (r.capacity) spool.ownership.push({ id: r.owner, weight: String(r.capacity) });
      if (r.remaining) spool.remaining.push({ id: r.owner, weight: String(r.remaining) });
    }
    return { partners, assets: assets.concat([...spools.values()]), categories: this.categories() };
  }
  create(body, actor, partners, printers) {
    const {
      kind = 'none',
      asset = null,
      categoryId,
      criterion = 'ownership',
      members,
      paidBy,
      description,
      totalCents,
      requestId,
      reason = '',
    } = body;
    const fingerprint = JSON.stringify([
      kind,
      asset,
      categoryId,
      criterion,
      members,
      paidBy,
      description,
      totalCents,
      reason,
      body.revision,
      body.suggested,
    ]);
    if (typeof requestId !== 'string') throw new Error('Invalid request ID');
    const prior = this.db
      .prepare(
        'SELECT e.id,e.created_by,c.fingerprint FROM expenses e LEFT JOIN expense_context c ON c.expense=e.id WHERE e.request_id=?'
      )
      .get(requestId);
    if (prior) {
      if (prior.created_by !== actor || prior.fingerprint !== fingerprint)
        throw Object.assign(new Error('requestId already used for another expense'), { status: 409 });
      return { created: false, expense: this.store.get(prior.id) };
    }
    const options = this.options(partners, printers);
    const category = options.categories.find((c) => c.id === categoryId);
    if (!category || (category.scopes.length && !category.scopes.includes(kind)))
      throw new Error('Select a valid category');
    const target = options.assets.find((a) => a.kind === kind && a.id === asset);
    if (
      (kind === 'none' ? asset !== null : !target) ||
      !(criterion === 'ownership' || (kind === 'spool' && criterion === 'remaining'))
    )
      throw new Error('Invalid expense target');
    const suggested = target ? target[criterion] : partners.map(({ id }) => ({ id, weight: '1' }));
    const valid = (id) => partners.some((p) => p.id === id);
    if (!suggested.length || !suggested.every((m) => valid(m.id)) || !valid(paidBy))
      throw new Error('Check partners and asset ownership');
    if (
      target?.revision !== body.revision ||
      (body.suggested !== undefined && JSON.stringify(body.suggested) !== JSON.stringify(suggested))
    )
      throw Object.assign(new Error('Allocation changed. Reopen the expense.'), { status: 409 });
    if (!Array.isArray(members) || members.length > 100 || members.some((m) => !m || !valid(m.id)))
      throw new Error('Unknown member');
    splitExpense(totalCents, members);
    if (typeof reason !== 'string' || reason.length > 500 || (!sameAllocation(suggested, members) && !reason.trim()))
      throw new Error('Explain the change to the allocation');
    const context = [
      category.id,
      category.name,
      kind,
      asset,
      target?.label ?? null,
      target?.revision ?? null,
      criterion,
      JSON.stringify(suggested),
      reason.trim(),
      fingerprint,
    ];
    return this.store.create(body, actor, valid, null, context);
  }
  history(viewer, name, expenseIds = null) {
    const rows = this.db
      .prepare(
        `SELECT e.id expense, COALESCE(c.category,p.category) category,c.kind,c.asset,
      COALESCE(c.label,p.name) label,c.criterion,c.reason,c.suggested,e.description,e.created_at created,
      (SELECT substr(e.description, length('Print: ') + 1) FROM attempt_closings x WHERE x.expense_id=e.id) printed,
      e.created_by actor,e.total_cents total,COALESCE(e.paid_by,a.member_id) payer
      FROM expenses e LEFT JOIN expense_context c ON c.expense=e.id LEFT JOIN printer_costs p ON p.expense=e.id
      LEFT JOIN financial_party_assignments a ON a.kind='expense' AND a.record_id=e.id
      WHERE ((? IS NULL AND c.expense IS NOT NULL) OR e.id IN (SELECT value FROM json_each(?)))
      AND (? IS NULL OR COALESCE(e.paid_by,a.member_id)=? OR EXISTS(SELECT 1 FROM expense_shares s WHERE s.expense_id=e.id AND s.user_id=?))
      ORDER BY e.created_at DESC`
      )
      .all(expenseIds === null ? null : 1, JSON.stringify(expenseIds), viewer, viewer, viewer);
    const entries = this.db.prepare(
      `SELECT user_id id,weight,cents,EXISTS(SELECT 1 FROM financial_entries f WHERE f.original_id='expense:'||expense_id||':'||expense_shares.user_id AND f.kind='reversal') reversed FROM expense_shares WHERE expense_id=?`
    );
    return rows.map((r) => {
      const visible = (m) => !viewer || r.payer === viewer || viewer === m.id;
      const describe = (m) => ({ ...m, username: name(m.id) });
      return {
        ...r,
        actorId: r.actor, payerId: r.payer,
        actor: name(r.actor),
        payer: r.payer ? name(r.payer) : null,
        suggested: JSON.parse(r.suggested || '[]')
          .filter(visible)
          .map(describe),
        applied: entries.all(r.expense).filter(visible).map(describe),
      };
    });
  }
}
module.exports = { SharedExpenses, migration };

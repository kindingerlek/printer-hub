const { splitExpense } = require('./expense-split');

const migration = `
  BEGIN IMMEDIATE;
  CREATE TABLE printer_ownership (
    printer TEXT NOT NULL, revision INTEGER NOT NULL, owners TEXT NOT NULL,
    actor TEXT NOT NULL, created INTEGER NOT NULL, PRIMARY KEY(printer, revision)
  );
  CREATE TABLE printer_costs (
    expense TEXT PRIMARY KEY REFERENCES expenses(id), printer TEXT NOT NULL,
    revision INTEGER NOT NULL, name TEXT NOT NULL, category TEXT NOT NULL CHECK(category IN ('maintenance','part')),
    FOREIGN KEY(printer,revision) REFERENCES printer_ownership(printer,revision)
  );
  PRAGMA user_version = 13;
  COMMIT;`;

class PrinterAssets {
  constructor(store) {
    this.store = store;
    this.db = store.db;
  }

  current(printer) {
    const row = this.db
      .prepare('SELECT revision, owners FROM printer_ownership WHERE printer=? ORDER BY revision DESC LIMIT 1')
      .get(printer);
    return row ? { revision: row.revision, owners: JSON.parse(row.owners) } : { revision: 0, owners: [] };
  }

  setOwners({ printer, revision, owners }, actor, exists) {
    if (!Number.isSafeInteger(revision) || revision < 0 || !Array.isArray(owners) || owners.length > 100)
      throw new Error('Invalid printer ownership');
    const members = owners.map(({ id, weight }) => ({ id, weight }));
    splitExpense(0, members);
    if (members.some((m) => !exists(m.id))) throw new Error('Unknown member');
    const result = this.db
      .prepare(
        `INSERT INTO printer_ownership(printer,revision,owners,actor,created)
      SELECT ?,?,?,?,? WHERE (SELECT COALESCE(MAX(revision),0) FROM printer_ownership WHERE printer=?)=?`
      )
      .run(printer, revision + 1, JSON.stringify(members), actor, Date.now(), printer, revision);
    if (!result.changes)
      throw Object.assign(new Error('Printer shares changed. Refresh before saving.'), { status: 409 });
  }

  charge({ printer, revision, category, description, totalCents, paidBy, requestId }, name, actor, exists) {
    if (!['maintenance', 'part'].includes(category) || !paidBy || !Number.isSafeInteger(revision) || revision < 1)
      throw new Error('Select printer owners, cost type and payer');
    const row = this.db
      .prepare('SELECT owners FROM printer_ownership WHERE printer=? AND revision=?')
      .get(printer, revision);
    if (!row) throw new Error('Invalid printer ownership');
    return this.store.create(
      { requestId, description, totalCents, paidBy, members: JSON.parse(row.owners) },
      actor,
      exists,
      { printer, revision, name, category }
    );
  }

  report(printers, viewer, name) {
    const assets = [];
    for (const { id, name: label } of printers) {
      const { revision, owners } = this.current(id);
      if (viewer && !owners.some((o) => o.id === viewer)) continue;
      assets.push({ id, name: label, revision, owners: owners.map((o) => ({ ...o, username: name(o.id) })) });
    }
    // Historical visibility is based on the original shares, even after ownership changes.
    const costs = this.db
      .prepare(
        `SELECT p.asset printer,p.label name,p.category,p.revision,e.id,e.created_at created,e.description,
      e.total_cents totalCents,e.paid_by payer,s.user_id owner,s.weight,s.cents,
      EXISTS(SELECT 1 FROM financial_entries r WHERE r.kind='reversal' AND r.original_id='expense:'||e.id||':'||s.user_id) reversed
      FROM asset_costs p JOIN expenses e ON e.id=p.expense JOIN expense_shares s ON s.expense_id=e.id
      WHERE p.kind='printer' AND (? IS NULL OR s.user_id=? OR e.paid_by=?)
      ORDER BY e.created_at DESC,e.id,s.user_id`
      )
      .all(viewer, viewer, viewer);
    for (const c of costs) {
      c.ownerName = name(c.owner);
      c.payerName = name(c.payer);
    }
    return { assets, costs };
  }
}
module.exports = { migration, PrinterAssets };

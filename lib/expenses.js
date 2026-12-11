const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { splitExpense } = require('./expense-split');
const { reduceDebts } = require('./debt-reduction');

class ExpenseStore {
  constructor(dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(path.join(dataDir, 'kobra-x.sqlite'));
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    const version = this.db.prepare('PRAGMA user_version').get().user_version;
    if (version > 10) throw new Error('Kobra X database version is newer than this application');
    if (version === 0) this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE expenses (
        id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, description TEXT NOT NULL,
        total_cents INTEGER NOT NULL CHECK(total_cents > 0), created_at INTEGER NOT NULL,
        created_by TEXT NOT NULL
      );
      CREATE TABLE expense_shares (
        expense_id TEXT NOT NULL REFERENCES expenses(id), user_id TEXT NOT NULL,
        weight TEXT NOT NULL, cents INTEGER NOT NULL CHECK(cents >= 0),
        PRIMARY KEY (expense_id, user_id)
      );
      CREATE INDEX expense_shares_user ON expense_shares(user_id, expense_id);
      PRAGMA user_version = 1;
      COMMIT;
    `);
    if (version < 2) this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE financial_entries (
        id TEXT PRIMARY KEY, request_id TEXT NOT NULL UNIQUE, user_id TEXT NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('payment', 'reversal')),
        cents INTEGER NOT NULL, description TEXT NOT NULL, created_at INTEGER NOT NULL,
        created_by TEXT NOT NULL, original_id TEXT UNIQUE
      );
      CREATE INDEX financial_entries_user ON financial_entries(user_id, created_at);
      PRAGMA user_version = 2;
      COMMIT;
    `);
    if (version < 3) this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE print_requests (
        id TEXT PRIMARY KEY, owner_id TEXT NOT NULL, title TEXT NOT NULL,
        notes TEXT NOT NULL, status TEXT NOT NULL, file_name TEXT NOT NULL,
        file_sha256 TEXT NOT NULL, file_data BLOB NOT NULL, version INTEGER NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        decided_by TEXT, decided_at INTEGER, decision_reason TEXT
      );
      CREATE INDEX print_requests_owner ON print_requests(owner_id, created_at);
      PRAGMA user_version = 3;
      COMMIT;
    `);
    if (version < 4) this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE request_versions (
        request_id TEXT NOT NULL REFERENCES print_requests(id), version INTEGER NOT NULL,
        file_name TEXT NOT NULL, file_sha256 TEXT NOT NULL, file_data BLOB NOT NULL,
        submitted_by TEXT NOT NULL, submitted_at INTEGER NOT NULL,
        decision TEXT, decided_by TEXT, decided_at INTEGER, decision_reason TEXT,
        PRIMARY KEY (request_id, version)
      );
      INSERT INTO request_versions
        SELECT id, version, file_name, file_sha256, file_data, owner_id, created_at,
          CASE WHEN status IN ('approved', 'rejected') THEN status ELSE NULL END,
          decided_by, decided_at, decision_reason FROM print_requests;
      PRAGMA user_version = 4;
      COMMIT;
    `);
    if (version < 5) this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE request_queue (request_id TEXT PRIMARY KEY REFERENCES print_requests(id), position INTEGER NOT NULL);
      CREATE TABLE request_queue_state (id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL);
      CREATE TABLE request_queue_events (id INTEGER PRIMARY KEY, actor_id TEXT NOT NULL, occurred_at INTEGER NOT NULL, reason TEXT NOT NULL, old_order TEXT NOT NULL, new_order TEXT NOT NULL);
      INSERT INTO request_queue_state VALUES (1, 0);
      INSERT INTO request_queue SELECT id, ROW_NUMBER() OVER (ORDER BY decided_at, id) FROM print_requests WHERE status = 'approved';
      PRAGMA user_version = 5;
      COMMIT;
    `);
    if (version < 6) this.db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE expenses ADD COLUMN paid_by TEXT;
      ALTER TABLE financial_entries ADD COLUMN recipient_id TEXT;
      PRAGMA user_version = 6;
      COMMIT;
    `);
    if (version < 7) this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE financial_party_assignments (
        kind TEXT NOT NULL CHECK(kind IN ('expense', 'payment')), record_id TEXT NOT NULL,
        member_id TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY(kind, record_id)
      );
      PRAGMA user_version = 7;
      COMMIT;
    `);
    if (version < 8) this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE job_filament_snapshots (
        job_id TEXT PRIMARY KEY, printer_id TEXT NOT NULL, observed_at INTEGER NOT NULL,
        started_at INTEGER NOT NULL, slots_json TEXT NOT NULL
      );
      PRAGMA user_version = 8;
      COMMIT;
    `);
    if (version < 9) this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE display_settings (id INTEGER PRIMARY KEY CHECK(id = 1), currency TEXT NOT NULL);
      INSERT INTO display_settings VALUES (1, 'BRL');
      PRAGMA user_version = 9;
      COMMIT;
    `);
    if (version < 10) this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE filament_telemetry (
        job_id TEXT NOT NULL, observed_at INTEGER NOT NULL, total_mm REAL NOT NULL,
        delta_mm REAL, slot INTEGER, reason TEXT NOT NULL, source TEXT NOT NULL, PRIMARY KEY(job_id, observed_at)
      );
      CREATE TABLE spool_debits (
        job_id TEXT NOT NULL, spool_id INTEGER NOT NULL, grams REAL NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('prepared','sending','uncertain','applied')),
        created_by TEXT NOT NULL, created_at INTEGER NOT NULL, reason TEXT NOT NULL,
        updated_at INTEGER NOT NULL, spool_url TEXT NOT NULL, PRIMARY KEY(job_id, spool_id)
      );
      CREATE TABLE spool_debit_events (
        id INTEGER PRIMARY KEY, job_id TEXT NOT NULL, spool_id INTEGER NOT NULL,
        actor TEXT NOT NULL, occurred_at INTEGER NOT NULL, action TEXT NOT NULL, reason TEXT NOT NULL
      );
      PRAGMA user_version = 10;
      COMMIT;
    `);
  }

  create({ requestId, description, totalCents, members, paidBy = null }, actor, userExists) {
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) throw new Error('A unique requestId of 16–100 letters, digits, _ or - is required');
    if (typeof description !== 'string' || !description.trim() || description.trim().length > 200) throw new Error('Description must be 1–200 characters');
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0) throw new Error('Total must be a positive integer number of cents');
    if (!Array.isArray(members) || members.length > 100) throw new Error('Provide at most 100 members');
    if (paidBy !== null && (typeof paidBy !== 'string' || !userExists(paidBy))) throw new Error('Unknown paying member');
    const shares = splitExpense(totalCents, members);
    if (members.some(({ id }) => !userExists(id))) throw new Error('Unknown member');
    const normalized = { description: description.trim(), totalCents, paidBy, members: members.map(({ id, weight }) => ({ id, weight })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT id FROM expenses WHERE request_id = ?').get(requestId);
      if (existing) {
        const prior = this.get(existing.id);
        const priorMembers = prior.shares.map(({ userId, weight }) => ({ id: userId, weight })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        if (prior.createdBy !== actor || JSON.stringify({ description: prior.description, totalCents: prior.totalCents, paidBy: prior.paidBy, members: priorMembers }) !== JSON.stringify(normalized)) {
          throw Object.assign(new Error('requestId already used for another expense'), { status: 409 });
        }
        this.db.exec('COMMIT');
        return { expense: prior, created: false };
      }
      const id = crypto.randomUUID();
      this.db.prepare('INSERT INTO expenses (id, request_id, description, total_cents, created_at, created_by, paid_by) VALUES (?, ?, ?, ?, ?, ?, ?)').run(id, requestId, normalized.description, totalCents, Date.now(), actor, paidBy);
      const insert = this.db.prepare('INSERT INTO expense_shares VALUES (?, ?, ?, ?)');
      for (let i = 0; i < members.length; i++) insert.run(id, members[i].id, members[i].weight, shares[i].cents);
      const expense = this.get(id);
      this.db.exec('COMMIT');
      return { expense, created: true };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  get(id) {
    const expense = this.db.prepare('SELECT id, request_id AS requestId, description, total_cents AS totalCents, created_at AS createdAt, created_by AS createdBy, paid_by AS paidBy FROM expenses WHERE id = ?').get(id);
    if (!expense) return null;
    return { ...expense, shares: this.db.prepare('SELECT user_id AS userId, weight, cents FROM expense_shares WHERE expense_id = ? ORDER BY user_id').all(id).map((row) => ({ ...row })) };
  }

  statement(userId, offset = 0, limit = 100) {
    return this.db.prepare(`SELECT * FROM (
      SELECT 'expense:' || e.id AS id, 'expense' AS kind, e.description, e.created_at AS createdAt,
        e.created_by AS createdBy, s.weight, s.cents, NULL AS originalId
      FROM expense_shares s JOIN expenses e ON e.id = s.expense_id WHERE s.user_id = ?
      UNION ALL
      SELECT id, kind, description, created_at, created_by, NULL, cents, original_id
      FROM financial_entries WHERE user_id = ?
      ) ORDER BY createdAt DESC, id DESC LIMIT ? OFFSET ?`).all(userId, userId, limit, offset).map((row) => ({ ...row }));
  }

  balance(userId) {
    const expense = this.db.prepare('SELECT COALESCE(SUM(cents), 0) AS total FROM expense_shares WHERE user_id = ?').get(userId).total;
    const entries = this.db.prepare('SELECT COALESCE(SUM(cents), 0) AS total FROM financial_entries WHERE user_id = ?').get(userId).total;
    if (!Number.isSafeInteger(expense + entries)) throw new Error('Balance exceeds supported range');
    return expense + entries;
  }

  record({ requestId, userId, kind, cents, description, originalId, recipientId = null }, actor, userExists) {
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) throw new Error('Invalid requestId');
    if (typeof userId !== 'string' || !userExists(userId)) throw new Error('Unknown member');
    if (!['payment', 'reversal'].includes(kind)) throw new Error('Unknown entry type');
    if (typeof description !== 'string' || !description.trim() || description.trim().length > 200) throw new Error('Description must be 1–200 characters');
    description = description.trim();
    if (kind === 'payment' && (!Number.isSafeInteger(cents) || cents <= 0)) throw new Error('Payment must be a positive number of cents');
    if (kind === 'payment' && originalId != null) throw new Error('Payment must not reference an entry');
    if (kind === 'payment' && recipientId !== null && (typeof recipientId !== 'string' || !userExists(recipientId) || recipientId === userId)) throw new Error('Invalid payment recipient');
    if (kind === 'reversal' && recipientId !== null) throw new Error('Reversal must not have a recipient');
    if (kind === 'reversal' && (typeof originalId !== 'string' || !originalId)) throw new Error('Original entry required');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.db.prepare('SELECT * FROM financial_entries WHERE request_id = ?').get(requestId);
      if (prior) {
        if (prior.created_by !== actor || prior.user_id !== userId || prior.kind !== kind || prior.description !== description ||
            (kind === 'payment' ? prior.cents !== -cents || prior.recipient_id !== recipientId : prior.original_id !== `${originalId}:${userId}`)) throw Object.assign(new Error('requestId already used for another entry'), { status: 409 });
        this.db.exec('COMMIT');
        return { id: prior.id, created: false };
      }
      let value = -cents;
      if (kind === 'reversal') {
        let original;
        if (originalId.startsWith('expense:')) {
          original = this.db.prepare('SELECT cents FROM expense_shares WHERE expense_id = ? AND user_id = ?').get(originalId.slice(8), userId);
        } else {
          original = this.db.prepare("SELECT cents FROM financial_entries WHERE id = ? AND user_id = ? AND kind = 'payment'").get(originalId, userId);
        }
        if (!original) throw new Error('Original entry not found');
        value = -original.cents;
      }
      const id = crypto.randomUUID();
      // Include the member in the unique reversal reference: a common expense
      // has a separate original share for each participant.
      const reference = kind === 'reversal' ? `${originalId}:${userId}` : null;
      if (reference && this.db.prepare('SELECT 1 FROM financial_entries WHERE original_id = ?').get(reference)) throw Object.assign(new Error('Entry already reversed'), { status: 409 });
      this.db.prepare('INSERT INTO financial_entries (id, request_id, user_id, kind, cents, description, created_at, created_by, original_id, recipient_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, requestId, userId, kind, value, description, Date.now(), actor, reference, recipientId);
      this.db.exec('COMMIT');
      return { id, created: true };
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
  debts() {
    const shares = this.db.prepare(`SELECT s.user_id AS debtor, COALESCE(e.paid_by, a.member_id) AS creditor, s.cents
      FROM expense_shares s JOIN expenses e ON e.id = s.expense_id
      LEFT JOIN financial_party_assignments a ON a.kind = 'expense' AND a.record_id = e.id
      WHERE COALESCE(e.paid_by, a.member_id) IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM financial_entries r WHERE r.kind = 'reversal' AND r.original_id = 'expense:' || e.id || ':' || s.user_id
      )`).all();
    const payments = this.db.prepare(`SELECT p.user_id AS payer, COALESCE(p.recipient_id, a.member_id) AS recipient, -p.cents AS cents
      FROM financial_entries p LEFT JOIN financial_party_assignments a ON a.kind = 'payment' AND a.record_id = p.id
      WHERE p.kind = 'payment' AND COALESCE(p.recipient_id, a.member_id) IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM financial_entries r WHERE r.kind = 'reversal' AND r.original_id = p.id || ':' || p.user_id
      )`).all();
    const obligations = shares.map((s) => ({ from: s.debtor, to: s.creditor, cents: s.cents }));
    // A recorded payment moves the same amount in the opposite direction.
    obligations.push(...payments.map((p) => ({ from: p.recipient, to: p.payer, cents: p.cents })));
    return {
      transfers: reduceDebts(obligations),
      missingExpenses: this.db.prepare("SELECT COUNT(*) AS count FROM expenses e WHERE e.paid_by IS NULL AND NOT EXISTS (SELECT 1 FROM financial_party_assignments a WHERE a.kind = 'expense' AND a.record_id = e.id)").get().count,
      missingPayments: this.db.prepare("SELECT COUNT(*) AS count FROM financial_entries p WHERE p.kind = 'payment' AND p.recipient_id IS NULL AND NOT EXISTS (SELECT 1 FROM financial_party_assignments a WHERE a.kind = 'payment' AND a.record_id = p.id)").get().count,
    };
  }
  missingParties() {
    return this.db.prepare(`SELECT 'expense' AS kind, e.id, e.description, e.total_cents AS cents, NULL AS payerId FROM expenses e
      WHERE e.paid_by IS NULL AND NOT EXISTS (SELECT 1 FROM financial_party_assignments a WHERE a.kind = 'expense' AND a.record_id = e.id)
      UNION ALL SELECT 'payment', p.id, p.description, -p.cents, p.user_id FROM financial_entries p
      WHERE p.kind = 'payment' AND p.recipient_id IS NULL AND NOT EXISTS (SELECT 1 FROM financial_party_assignments a WHERE a.kind = 'payment' AND a.record_id = p.id)`).all().map((row) => ({ ...row }));
  }
  assignParty({ kind, id, memberId }, actor, userExists) {
    if (!['expense', 'payment'].includes(kind) || typeof id !== 'string' || typeof memberId !== 'string' || !userExists(memberId)) throw new Error('Invalid assignment');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const record = this.missingParties().find((entry) => entry.kind === kind && entry.id === id);
      if (!record) throw Object.assign(new Error('Record is no longer awaiting an assignment'), { status: 409 });
      if (kind === 'payment' && record.payerId === memberId) throw new Error('Payer and recipient must differ');
      this.db.prepare('INSERT INTO financial_party_assignments VALUES (?, ?, ?, ?, ?)').run(kind, id, memberId, actor, Date.now());
      this.db.exec('COMMIT');
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
}

module.exports = { ExpenseStore };

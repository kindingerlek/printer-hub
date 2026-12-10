const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { splitExpense } = require('./expense-split');

class ExpenseStore {
  constructor(dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    this.db = new DatabaseSync(path.join(dataDir, 'kobra-x.sqlite'));
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    const version = this.db.prepare('PRAGMA user_version').get().user_version;
    if (version > 2) throw new Error('Kobra X database version is newer than this application');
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
  }

  create({ requestId, description, totalCents, members }, actor, userExists) {
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) throw new Error('A unique requestId of 16–100 letters, digits, _ or - is required');
    if (typeof description !== 'string' || !description.trim() || description.trim().length > 200) throw new Error('Description must be 1–200 characters');
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0) throw new Error('Total must be a positive integer number of cents');
    if (!Array.isArray(members) || members.length > 100) throw new Error('Provide at most 100 members');
    const shares = splitExpense(totalCents, members);
    if (members.some(({ id }) => !userExists(id))) throw new Error('Unknown member');
    const normalized = { description: description.trim(), totalCents, members: members.map(({ id, weight }) => ({ id, weight })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0) };
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT id FROM expenses WHERE request_id = ?').get(requestId);
      if (existing) {
        const prior = this.get(existing.id);
        const priorMembers = prior.shares.map(({ userId, weight }) => ({ id: userId, weight })).sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
        if (prior.createdBy !== actor || JSON.stringify({ description: prior.description, totalCents: prior.totalCents, members: priorMembers }) !== JSON.stringify(normalized)) {
          throw Object.assign(new Error('requestId already used for another expense'), { status: 409 });
        }
        this.db.exec('COMMIT');
        return { expense: prior, created: false };
      }
      const id = crypto.randomUUID();
      this.db.prepare('INSERT INTO expenses VALUES (?, ?, ?, ?, ?, ?)').run(id, requestId, normalized.description, totalCents, Date.now(), actor);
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
    const expense = this.db.prepare('SELECT id, request_id AS requestId, description, total_cents AS totalCents, created_at AS createdAt, created_by AS createdBy FROM expenses WHERE id = ?').get(id);
    if (!expense) return null;
    return { ...expense, shares: this.db.prepare('SELECT user_id AS userId, weight, cents FROM expense_shares WHERE expense_id = ? ORDER BY user_id').all(id).map((row) => ({ ...row })) };
  }

  statement(userId, offset = 0) {
    return this.db.prepare(`SELECT * FROM (
      SELECT 'expense:' || e.id AS id, 'expense' AS kind, e.description, e.created_at AS createdAt,
        e.created_by AS createdBy, s.weight, s.cents, NULL AS originalId
      FROM expense_shares s JOIN expenses e ON e.id = s.expense_id WHERE s.user_id = ?
      UNION ALL
      SELECT id, kind, description, created_at, created_by, NULL, cents, original_id
      FROM financial_entries WHERE user_id = ?
      ) ORDER BY createdAt DESC, id DESC LIMIT 100 OFFSET ?`).all(userId, userId, offset).map((row) => ({ ...row }));
  }

  balance(userId) {
    const expense = this.db.prepare('SELECT COALESCE(SUM(cents), 0) AS total FROM expense_shares WHERE user_id = ?').get(userId).total;
    const entries = this.db.prepare('SELECT COALESCE(SUM(cents), 0) AS total FROM financial_entries WHERE user_id = ?').get(userId).total;
    if (!Number.isSafeInteger(expense + entries)) throw new Error('Balance exceeds supported range');
    return expense + entries;
  }

  record({ requestId, userId, kind, cents, description, originalId }, actor, userExists) {
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId)) throw new Error('Invalid requestId');
    if (typeof userId !== 'string' || !userExists(userId)) throw new Error('Unknown member');
    if (!['payment', 'reversal'].includes(kind)) throw new Error('Unknown entry type');
    if (typeof description !== 'string' || !description.trim() || description.trim().length > 200) throw new Error('Description must be 1–200 characters');
    description = description.trim();
    if (kind === 'payment' && (!Number.isSafeInteger(cents) || cents <= 0)) throw new Error('Payment must be a positive number of cents');
    if (kind === 'payment' && originalId != null) throw new Error('Payment must not reference an entry');
    if (kind === 'reversal' && (typeof originalId !== 'string' || !originalId)) throw new Error('Original entry required');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.db.prepare('SELECT * FROM financial_entries WHERE request_id = ?').get(requestId);
      if (prior) {
        if (prior.created_by !== actor || prior.user_id !== userId || prior.kind !== kind || prior.description !== description ||
            (kind === 'payment' ? prior.cents !== -cents : prior.original_id !== `${originalId}:${userId}`)) throw Object.assign(new Error('requestId already used for another entry'), { status: 409 });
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
      this.db.prepare('INSERT INTO financial_entries VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').run(id, requestId, userId, kind, value, description, Date.now(), actor, reference);
      this.db.exec('COMMIT');
      return { id, created: true };
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }
}

module.exports = { ExpenseStore };

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { keepPrivate } = require('./private-file');
const { splitExpense } = require('./expense-split');
const { reduceDebts } = require('./debt-reduction');

class ExpenseStore {
  constructor(dataDir) {
    fs.mkdirSync(dataDir, { recursive: true });
    // Holds the push keys. SQLite gives its journal files the database's permissions.
    const file = path.join(dataDir, 'kobra-x.sqlite');
    if (!fs.existsSync(file)) fs.closeSync(fs.openSync(file, 'a', 0o600));
    keepPrivate(file, `${file}-journal`, `${file}-wal`, `${file}-shm`);
    this.db = new DatabaseSync(file);
    this.db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
    const version = this.db.prepare('PRAGMA user_version').get().user_version;
    if (version > 27) throw new Error('Kobra X database version is newer than this application');
    if (version === 0)
      this.db.exec(`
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
    if (version < 2)
      this.db.exec(`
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
    if (version < 3)
      this.db.exec(`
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
    if (version < 4)
      this.db.exec(`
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
    if (version < 5)
      this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE request_queue (request_id TEXT PRIMARY KEY REFERENCES print_requests(id), position INTEGER NOT NULL);
      CREATE TABLE request_queue_state (id INTEGER PRIMARY KEY CHECK(id = 1), revision INTEGER NOT NULL);
      CREATE TABLE request_queue_events (id INTEGER PRIMARY KEY, actor_id TEXT NOT NULL, occurred_at INTEGER NOT NULL, reason TEXT NOT NULL, old_order TEXT NOT NULL, new_order TEXT NOT NULL);
      INSERT INTO request_queue_state VALUES (1, 0);
      INSERT INTO request_queue SELECT id, ROW_NUMBER() OVER (ORDER BY decided_at, id) FROM print_requests WHERE status = 'approved';
      PRAGMA user_version = 5;
      COMMIT;
    `);
    if (version < 6)
      this.db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE expenses ADD COLUMN paid_by TEXT;
      ALTER TABLE financial_entries ADD COLUMN recipient_id TEXT;
      PRAGMA user_version = 6;
      COMMIT;
    `);
    if (version < 7)
      this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE financial_party_assignments (
        kind TEXT NOT NULL CHECK(kind IN ('expense', 'payment')), record_id TEXT NOT NULL,
        member_id TEXT NOT NULL, created_by TEXT NOT NULL, created_at INTEGER NOT NULL,
        PRIMARY KEY(kind, record_id)
      );
      PRAGMA user_version = 7;
      COMMIT;
    `);
    if (version < 8)
      this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE job_filament_snapshots (
        job_id TEXT PRIMARY KEY, printer_id TEXT NOT NULL, observed_at INTEGER NOT NULL,
        started_at INTEGER NOT NULL, slots_json TEXT NOT NULL
      );
      PRAGMA user_version = 8;
      COMMIT;
    `);
    if (version < 9)
      this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE display_settings (id INTEGER PRIMARY KEY CHECK(id = 1), currency TEXT NOT NULL);
      INSERT INTO display_settings VALUES (1, 'BRL');
      PRAGMA user_version = 9;
      COMMIT;
    `);
    if (version < 10)
      this.db.exec(`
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
    if (version < 11)
      this.db.exec(`
      BEGIN IMMEDIATE;
      ALTER TABLE request_versions ADD COLUMN message TEXT NOT NULL DEFAULT '';
      PRAGMA user_version = 11;
      COMMIT;
    `);
    const { migration, SpoolAccounts } = require('./spool-accounts');
    if (version < 12) this.db.exec(migration);
    this.spools = new SpoolAccounts(this.db);
    const assets = require('./printer-assets');
    if (version < 13) this.db.exec(assets.migration);
    this.assets = new assets.PrinterAssets(this);
    const transfers = require('./asset-transfers');
    if (version < 14) this.db.exec(transfers.migration);
    this.transfers = new transfers.AssetTransfers(this);
    const shared = require('./shared-expenses');
    if (version < 15) this.db.exec(shared.migration);
    // Version 16 was used by two branches: one added permission_audit, the other
    // spool_contributions. So what the database has decides, not only its number.
    const has = (table) => !!this.db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(table);
    if (version < 17 && !has('permission_audit')) this.db.exec(require('./permission-audit').migration);
    if (version < 17) this.db.exec(require('./print-requests').libraryMigration);
    if (version < 18) this.db.exec(`
      BEGIN IMMEDIATE;
      CREATE TABLE IF NOT EXISTS spool_contributions(
        spool INTEGER NOT NULL, revision INTEGER NOT NULL, actor TEXT NOT NULL,
        created INTEGER NOT NULL, mode TEXT NOT NULL, shares REAL,
        entries TEXT NOT NULL, PRIMARY KEY(spool,revision)
      );
      PRAGMA user_version = 18;
      COMMIT;`);
    if (version < 19) this.db.exec(require('./maintenance').migration);
    if (version < 20) this.db.exec(require('./notifications').migration);
    if (version < 21) this.db.exec(require('./maintenance').auditMigration);
    if (version < 22) this.db.exec(require('./print-requests').jobsMigration);
    // Version 23. Looked up by name, as some databases reached 24 without it.
    if (!this.db.prepare("SELECT 1 FROM sqlite_master WHERE name='print_dispatches'").get())
      this.db.exec(require('./dispatch').migration(Math.max(version, 23)));
    if (version < 24) this.db.exec(require('./print-requests').queueLogMigration);
    // Version 25, looked up by name for the same reason.
    if (!has('print_attempts')) this.db.exec(require('./attempts').migration(Math.max(version, 25)));
    if (version < 26) this.db.exec(require('./request-costs').migration);
    // Version 27, looked up by name too.
    if (!has('attempt_closings')) this.db.exec(require('./closings').migration);
    else if (version < 27) this.db.exec('PRAGMA user_version = 27');
    this.shared = new shared.SharedExpenses(this);
  }

  // Runs `work` as one step, together with any expense it creates.
  atomic(work) {
    this.db.exec('BEGIN IMMEDIATE');
    this.inside = true;
    try {
      const result = work();
      this.db.exec('COMMIT');
      return result;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    } finally {
      this.inside = false;
    }
  }

  create(
    { requestId, description, totalCents, members, paidBy = null },
    actor,
    userExists,
    asset = null,
    context = null
  ) {
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId))
      throw new Error('A unique requestId of 16–100 letters, digits, _ or - is required');
    if (typeof description !== 'string' || !description.trim() || description.trim().length > 200)
      throw new Error('Description must be 1–200 characters');
    if (!Number.isSafeInteger(totalCents) || totalCents <= 0)
      throw new Error('Total must be a positive integer number of cents');
    if (!Array.isArray(members) || members.length > 100) throw new Error('Provide at most 100 members');
    if (paidBy !== null && (typeof paidBy !== 'string' || !userExists(paidBy)))
      throw new Error('Unknown paying member');
    const shares = splitExpense(totalCents, members);
    if (members.some(({ id }) => !userExists(id))) throw new Error('Unknown member');
    const normalized = {
      description: description.trim(),
      totalCents,
      paidBy,
      members: members
        .map(({ id, weight }) => ({ id, weight }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)),
    };
    const step = (sql) => this.inside || this.db.exec(sql); // part of a larger step
    step('BEGIN IMMEDIATE');
    try {
      const existing = this.db.prepare('SELECT id FROM expenses WHERE request_id = ?').get(requestId);
      if (existing) {
        const prior = this.get(existing.id);
        const cost = this.db
          .prepare('SELECT printer, revision, category FROM printer_costs WHERE expense=?')
          .get(existing.id);
        if (
          cost?.printer !== asset?.printer ||
          cost?.revision !== asset?.revision ||
          cost?.category !== asset?.category
        )
          throw Object.assign(new Error('requestId already used for another expense'), { status: 409 });
        const priorMembers = prior.shares
          .map(({ userId, weight }) => ({ id: userId, weight }))
          .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        if (
          prior.createdBy !== actor ||
          JSON.stringify({
            description: prior.description,
            totalCents: prior.totalCents,
            paidBy: prior.paidBy,
            members: priorMembers,
          }) !== JSON.stringify(normalized)
        ) {
          throw Object.assign(new Error('requestId already used for another expense'), { status: 409 });
        }
        step('COMMIT');
        return { expense: prior, created: false };
      }
      const id = crypto.randomUUID();
      this.db
        .prepare(
          'INSERT INTO expenses (id, request_id, description, total_cents, created_at, created_by, paid_by) VALUES (?, ?, ?, ?, ?, ?, ?)'
        )
        .run(id, requestId, normalized.description, totalCents, Date.now(), actor, paidBy);
      if (context) this.db.prepare('INSERT INTO expense_context VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(id, ...context);
      if (asset) {
        if (this.assets.current(asset.printer).revision !== asset.revision)
          throw Object.assign(new Error('Printer shares changed. Refresh before saving.'), { status: 409 });
        this.db
          .prepare('INSERT INTO printer_costs VALUES (?,?,?,?,?)')
          .run(id, asset.printer, asset.revision, asset.name, asset.category);
      }
      const insert = this.db.prepare('INSERT INTO expense_shares VALUES (?, ?, ?, ?)');
      for (let i = 0; i < members.length; i++) insert.run(id, members[i].id, members[i].weight, shares[i].cents);
      const expense = this.get(id);
      step('COMMIT');
      return { expense, created: true };
    } catch (err) {
      step('ROLLBACK');
      throw err;
    }
  }

  get(id) {
    const expense = this.db
      .prepare(
        'SELECT id, request_id AS requestId, description, total_cents AS totalCents, created_at AS createdAt, created_by AS createdBy, paid_by AS paidBy FROM expenses WHERE id = ?'
      )
      .get(id);
    if (!expense) return null;
    return {
      ...expense,
      shares: this.db
        .prepare('SELECT user_id AS userId, weight, cents FROM expense_shares WHERE expense_id = ? ORDER BY user_id')
        .all(id)
        .map((row) => ({ ...row })),
    };
  }

  statement(userId, offset = 0, limit = 100) {
    return this.ledger([userId], { offset, limit }).map(({ userId: _, ...entry }) => entry);
  }

  ledger(
    ids,
    {
      offset = 0,
      limit = 11,
      totals = false,
      includeAdvances = false,
      aggregateExpenses = false,
      sourcesOnly = false,
      sort = 'createdAt',
      direction = 'desc',
      filters = {},
    } = {}
  ) {
    // Show a payer who has no personal share the receipt without charging them.
    const advances = includeAdvances
      ? `UNION ALL
      SELECT COALESCE(e.paid_by,a.member_id),'expense:'||e.id,'advance',e.description,e.created_at,e.created_by,NULL,0,NULL
      FROM expenses e LEFT JOIN financial_party_assignments a ON a.kind='expense' AND a.record_id=e.id
      WHERE NOT EXISTS (SELECT 1 FROM expense_shares s WHERE s.expense_id=e.id AND s.user_id=COALESCE(e.paid_by,a.member_id))`
      : '';
    const projection = sourcesOnly
      ? 'DISTINCT kind'
      : totals
        ? 'userId, SUM(cents) cents, COUNT(*) count'
        : aggregateExpenses
          ? 'id, MIN(userId) userId, GROUP_CONCAT(DISTINCT userId) partnerIds, kind, description, MAX(createdAt) createdAt, MAX(createdBy) createdBy, SUM(cents) cents, MAX(originalId) originalId'
          : '*';
    const sortColumn =
      { createdAt: 'createdAt', userId: 'userId', kind: 'kind', description: 'description', cents: 'cents' }[sort] ||
      'createdAt';
    const order = sourcesOnly
      ? 'ORDER BY kind'
      : totals
        ? 'GROUP BY userId'
        : aggregateExpenses
          ? `GROUP BY id ORDER BY ${sortColumn} ${direction === 'asc' ? 'ASC' : 'DESC'},id DESC LIMIT ? OFFSET ?`
          : `ORDER BY ${sortColumn} ${direction === 'asc' ? 'ASC' : 'DESC'},id DESC,userId LIMIT ? OFFSET ?`;
    const clauses = [];
    const params = [];
    if (ids.length) {
      clauses.push('userId IN (SELECT value FROM json_each(?))');
      params.push(JSON.stringify(ids));
    }
    for (const [key, column] of Object.entries({ kind: 'kind', description: 'description' })) {
      const values = Array.isArray(filters[key]) ? filters[key] : filters[key] ? [filters[key]] : [];
      if (values.length) {
        clauses.push(`${column} IN (SELECT value FROM json_each(?))`);
        params.push(JSON.stringify(values));
      }
    }
    const filter = clauses.length ? 'WHERE ' + clauses.join(' AND ') : '';
    if (!totals && !sourcesOnly) params.push(limit, offset);
    return this.db
      .prepare(
        `SELECT ${projection} FROM (
      SELECT s.user_id AS userId, 'expense:' || e.id AS id, COALESCE(p.category,'expense') AS kind, COALESCE(c.category || ' · ', '') || COALESCE(c.label || ' · ',p.name || ' · ', '') || e.description AS description, e.created_at AS createdAt,
        e.created_by AS createdBy, s.weight, s.cents, NULL AS originalId
      FROM expense_shares s JOIN expenses e ON e.id = s.expense_id LEFT JOIN printer_costs p ON p.expense=e.id LEFT JOIN expense_context c ON c.expense=e.id
      UNION ALL
      SELECT user_id, id, kind, description, created_at, created_by, NULL, cents, original_id
      FROM financial_entries
      UNION ALL
      SELECT consumer, 'filament:' || job || ':' || spool || ':' || owner, 'filament',
        '#' || spool || ' · ' || (mg / 1000.0) || ' g · ' || job, created, actor, NULL, cents, NULL
      FROM spool_charges
      UNION ALL
      SELECT buyer, 'transfer:' || id, 'transfer', label || ' · ' || effective, created, actor, NULL, cents, NULL
      FROM asset_transfers WHERE cents > 0
      ${advances}
    ) ${filter} ${order}`
      )
      .all(...params)
      .map((row) => ({ ...row }));
  }

  // Enrich only the rows of the authorized page. Never accept client-supplied entry IDs here.
  statementDetails(rows, viewer, name) {
    const ids = (prefix) => rows.filter((r) => r.id.startsWith(prefix)).map((r) => r.id.slice(prefix.length));
    const expenses = this.shared.history(viewer, name, ids('expense:'));
    const purchases = ids('transfer:');
    const transfers = purchases.length ? this.transfers.events(viewer, name, purchases) : [];
    const payment = this.db.prepare(`SELECT COALESCE(f.recipient_id,a.member_id) recipient,
        i.number,i.due,i.transfer,t.label,r.created_at reversedAt,r.description reversal
      FROM financial_entries f
      LEFT JOIN financial_party_assignments a ON a.kind='payment' AND a.record_id=f.id
      LEFT JOIN installment_payments p ON p.entry=f.id
      LEFT JOIN asset_installments i ON i.transfer=p.transfer AND i.number=p.number
      LEFT JOIN asset_transfers t ON t.id=i.transfer
      LEFT JOIN financial_entries r ON r.original_id=f.id||':'||f.user_id
      WHERE f.id=? AND f.user_id=?`);
    const original = this.db
      .prepare(`SELECT description,NULL printed,created_at created,cents FROM financial_entries WHERE id=? AND user_id=?
      UNION ALL SELECT e.description,(SELECT substr(e.description, length('Print: ') + 1) FROM attempt_closings x WHERE x.expense_id=e.id),e.created_at,s.cents FROM expenses e JOIN expense_shares s ON s.expense_id=e.id
      WHERE 'expense:'||e.id=? AND s.user_id=?`);
    const filament = this.db.prepare(`SELECT c.job,c.spool,c.owner,c.mg,a.request,a.version FROM spool_charges c
      JOIN spool_assignments a USING(job) WHERE c.consumer=? AND 'filament:'||c.job||':'||c.spool||':'||c.owner=?`);
    function detail(row) {
      if (row.id.startsWith('expense:')) return expenses.find((d) => 'expense:' + d.expense === row.id);
      const actor = name(row.createdBy);
      if (row.kind === 'transfer')
        return { type: 'transfer', movement: transfers.find((t) => 'transfer:' + t.id === row.id) };
      if (row.kind === 'payment') {
        const p = payment.get(row.id, row.userId);
        return { ...p, type: 'payment', actorId: row.createdBy, actor, recipientId: p.recipient, recipient: p.recipient ? name(p.recipient) : null };
      }
      if (row.kind === 'reversal') {
        const id = row.originalId.slice(0, -row.userId.length - 1);
        return { type: 'reversal', actorId: row.createdBy, actor, id, ...original.get(id, row.userId, id, row.userId) };
      }
      if (row.kind === 'filament') {
        const usage = filament.get(row.userId, row.id);
        return { ...usage, type: 'filament', actorId: row.createdBy, actor, ownerId: usage.owner, owner: name(usage.owner) };
      }
    }
    return rows.map((row) => ({ ...row, username: name(row.userId), detail: detail(row) }));
  }

  printStats(userId, jobs) {
    const rows = this.db
      .prepare(
        `SELECT job,SUM(mg) mg,SUM(cents) cents FROM spool_usage
      JOIN spool_assignments USING(job) WHERE consumer=? GROUP BY job`
      )
      .all(userId);
    const index = new Map(jobs.map((job) => [job.id, job]));
    const stats = { prints: rows.length, completed: 0, seconds: 0, missingTime: 0, mg: 0, cents: 0 };
    for (const row of rows) {
      const job = index.get(row.job);
      stats.mg += row.mg;
      stats.cents += row.cents;
      if (job?.outcome === 'completed') stats.completed++;
      if (Number.isFinite(job?.printSeconds) && job.printSeconds > 0) stats.seconds += job.printSeconds;
      else stats.missingTime++;
    }
    return stats;
  }

  balance(userId) {
    const expense = this.db
      .prepare('SELECT COALESCE(SUM(cents), 0) AS total FROM expense_shares WHERE user_id = ?')
      .get(userId).total;
    const entries = this.db
      .prepare('SELECT COALESCE(SUM(cents), 0) AS total FROM financial_entries WHERE user_id = ?')
      .get(userId).total;
    const filament = this.db
      .prepare('SELECT COALESCE(SUM(cents), 0) AS total FROM spool_charges WHERE consumer = ?')
      .get(userId).total;
    const purchases = this.db
      .prepare('SELECT COALESCE(SUM(cents),0) total FROM asset_transfers WHERE buyer=?')
      .get(userId).total;
    if (!Number.isSafeInteger(expense + entries + filament + purchases))
      throw new Error('Balance exceeds supported range');
    return expense + entries + filament + purchases;
  }

  record({ requestId, userId, kind, cents, description, originalId, recipientId = null }, actor, userExists) {
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{16,100}$/.test(requestId))
      throw new Error('Invalid requestId');
    if (typeof userId !== 'string' || !userExists(userId)) throw new Error('Unknown member');
    if (!['payment', 'reversal'].includes(kind)) throw new Error('Unknown entry type');
    if (typeof description !== 'string' || !description.trim() || description.trim().length > 200)
      throw new Error('Description must be 1–200 characters');
    description = description.trim();
    if (kind === 'payment' && (!Number.isSafeInteger(cents) || cents <= 0))
      throw new Error('Payment must be a positive number of cents');
    if (kind === 'payment' && originalId != null) throw new Error('Payment must not reference an entry');
    if (
      kind === 'payment' &&
      recipientId !== null &&
      (typeof recipientId !== 'string' || !userExists(recipientId) || recipientId === userId)
    )
      throw new Error('Invalid payment recipient');
    if (kind === 'reversal' && recipientId !== null) throw new Error('Reversal must not have a recipient');
    if (kind === 'reversal' && (typeof originalId !== 'string' || !originalId))
      throw new Error('Original entry required');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const prior = this.db.prepare('SELECT * FROM financial_entries WHERE request_id = ?').get(requestId);
      if (prior) {
        if (
          prior.created_by !== actor ||
          prior.user_id !== userId ||
          prior.kind !== kind ||
          prior.description !== description ||
          (kind === 'payment'
            ? prior.cents !== -cents || prior.recipient_id !== recipientId
            : prior.original_id !== `${originalId}:${userId}`)
        )
          throw Object.assign(new Error('requestId already used for another entry'), { status: 409 });
        this.db.exec('COMMIT');
        return { id: prior.id, created: false };
      }
      let value = -cents;
      if (kind === 'reversal') {
        let original;
        if (originalId.startsWith('expense:')) {
          original = this.db
            .prepare('SELECT cents FROM expense_shares WHERE expense_id = ? AND user_id = ?')
            .get(originalId.slice(8), userId);
        } else {
          original = this.db
            .prepare("SELECT cents FROM financial_entries WHERE id = ? AND user_id = ? AND kind = 'payment'")
            .get(originalId, userId);
        }
        if (!original) throw new Error('Original entry not found');
        value = -original.cents;
      }
      const id = crypto.randomUUID();
      // Include the member in the unique reversal reference: a common expense
      // has a separate original share for each participant.
      const reference = kind === 'reversal' ? `${originalId}:${userId}` : null;
      if (reference && this.db.prepare('SELECT 1 FROM financial_entries WHERE original_id = ?').get(reference))
        throw Object.assign(new Error('Entry already reversed'), { status: 409 });
      this.db
        .prepare(
          'INSERT INTO financial_entries (id, request_id, user_id, kind, cents, description, created_at, created_by, original_id, recipient_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
        )
        .run(id, requestId, userId, kind, value, description, Date.now(), actor, reference, recipientId);
      this.db.exec('COMMIT');
      return { id, created: true };
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
  debts() {
    const shares = this.db
      .prepare(
        `SELECT s.user_id AS debtor, COALESCE(e.paid_by, a.member_id) AS creditor, s.cents
      FROM expense_shares s JOIN expenses e ON e.id = s.expense_id
      LEFT JOIN financial_party_assignments a ON a.kind = 'expense' AND a.record_id = e.id
      WHERE COALESCE(e.paid_by, a.member_id) IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM financial_entries r WHERE r.kind = 'reversal' AND r.original_id = 'expense:' || e.id || ':' || s.user_id
      )`
      )
      .all();
    const payments = this.db
      .prepare(
        `SELECT p.user_id AS payer, COALESCE(p.recipient_id, a.member_id) AS recipient, -p.cents AS cents
      FROM financial_entries p LEFT JOIN financial_party_assignments a ON a.kind = 'payment' AND a.record_id = p.id
      WHERE p.kind = 'payment' AND COALESCE(p.recipient_id, a.member_id) IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM financial_entries r WHERE r.kind = 'reversal' AND r.original_id = p.id || ':' || p.user_id
      )`
      )
      .all();
    const obligations = shares.map((s) => ({ from: s.debtor, to: s.creditor, cents: s.cents }));
    for (const row of this.db.prepare('SELECT consumer,owner,cents FROM spool_charges').iterate()) {
      obligations.push({ from: row.consumer, to: row.owner, cents: row.cents });
    }
    for (const row of this.db.prepare('SELECT buyer,seller,cents FROM asset_transfers WHERE cents>0').iterate()) {
      obligations.push({ from: row.buyer, to: row.seller, cents: row.cents });
    }
    // A recorded payment moves the same amount in the opposite direction.
    obligations.push(...payments.map((p) => ({ from: p.recipient, to: p.payer, cents: p.cents })));
    return {
      transfers: reduceDebts(obligations),
      missingExpenses: this.db
        .prepare(
          "SELECT COUNT(*) AS count FROM expenses e WHERE e.paid_by IS NULL AND NOT EXISTS (SELECT 1 FROM financial_party_assignments a WHERE a.kind = 'expense' AND a.record_id = e.id)"
        )
        .get().count,
      missingPayments: this.db
        .prepare(
          "SELECT COUNT(*) AS count FROM financial_entries p WHERE p.kind = 'payment' AND p.recipient_id IS NULL AND NOT EXISTS (SELECT 1 FROM financial_party_assignments a WHERE a.kind = 'payment' AND a.record_id = p.id)"
        )
        .get().count,
    };
  }
  missingParties() {
    return this.db
      .prepare(
        `SELECT 'expense' AS kind, e.id, e.description, e.total_cents AS cents, NULL AS payerId FROM expenses e
      WHERE e.paid_by IS NULL AND NOT EXISTS (SELECT 1 FROM financial_party_assignments a WHERE a.kind = 'expense' AND a.record_id = e.id)
      UNION ALL SELECT 'payment', p.id, p.description, -p.cents, p.user_id FROM financial_entries p
      WHERE p.kind = 'payment' AND p.recipient_id IS NULL AND NOT EXISTS (SELECT 1 FROM financial_party_assignments a WHERE a.kind = 'payment' AND a.record_id = p.id)`
      )
      .all()
      .map((row) => ({ ...row }));
  }
  assignParty({ kind, id, memberId }, actor, userExists) {
    if (
      !['expense', 'payment'].includes(kind) ||
      typeof id !== 'string' ||
      typeof memberId !== 'string' ||
      !userExists(memberId)
    )
      throw new Error('Invalid assignment');
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const record = this.missingParties().find((entry) => entry.kind === kind && entry.id === id);
      if (!record) throw Object.assign(new Error('Record is no longer awaiting an assignment'), { status: 409 });
      if (kind === 'payment' && record.payerId === memberId) throw new Error('Payer and recipient must differ');
      this.db
        .prepare('INSERT INTO financial_party_assignments VALUES (?, ?, ?, ?, ?)')
        .run(kind, id, memberId, actor, Date.now());
      this.db.exec('COMMIT');
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }
}

module.exports = { ExpenseStore };

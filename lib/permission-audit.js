// Who changed whose access, and from what to what. Names are kept as they were,
// so entries stay readable after an account is deleted.
const migration = `
  BEGIN IMMEDIATE;
  CREATE TABLE permission_audit(
    seq INTEGER PRIMARY KEY, at INTEGER NOT NULL, action TEXT NOT NULL,
    actor TEXT, actor_name TEXT NOT NULL, target TEXT NOT NULL, target_name TEXT NOT NULL,
    before TEXT, after TEXT
  );
  CREATE INDEX permission_audit_target ON permission_audit(target,seq);
  PRAGMA user_version = 16;
  COMMIT;`;

class PermissionAudit {
  constructor(db) { this.db = db; }

  // Stores the entry and runs `save` as one step: neither happens without the other.
  record({ action, actor, target, before, after }, save) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare(`INSERT INTO permission_audit(at,action,actor,actor_name,target,target_name,before,after)
        VALUES (?,?,?,?,?,?,?,?)`).run(Date.now(), action, actor?.id ?? null, actor?.username ?? 'system',
        target.id, target.username, before ? JSON.stringify(before) : null, after ? JSON.stringify(after) : null);
      save();
      this.db.exec('COMMIT');
    } catch (err) { this.db.exec('ROLLBACK'); throw err; }
  }

  list(target = null, limit = 50) {
    return this.db.prepare(`SELECT seq,at,action,actor,actor_name actorName,target,target_name targetName,before,after
      FROM permission_audit WHERE ? IS NULL OR target=? ORDER BY seq DESC LIMIT ?`).all(target, target, limit)
      .map((row) => ({ ...row, before: JSON.parse(row.before), after: JSON.parse(row.after) }));
  }
}

module.exports = { PermissionAudit, migration };

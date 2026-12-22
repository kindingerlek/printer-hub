// Each person's notifications. Opening the bell sees those that only inform. The
// others stay unseen until acted on, and their pending action only ends when
// whatever caused it is dealt with.
const { TYPES } = require('./notification-catalog');

const migration = `
BEGIN IMMEDIATE;
CREATE TABLE notifications(
  id INTEGER PRIMARY KEY, user TEXT NOT NULL, key TEXT NOT NULL, type TEXT NOT NULL, stage TEXT NOT NULL,
  printer TEXT, params TEXT NOT NULL, link TEXT NOT NULL, action INTEGER NOT NULL,
  created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, read_at INTEGER, resolved_at INTEGER,
  archived_at INTEGER, snoozed_until INTEGER, UNIQUE(user, key)
);
CREATE INDEX notifications_key ON notifications(key);
CREATE TABLE notification_prefs(
  user TEXT NOT NULL, type TEXT NOT NULL, bell INTEGER NOT NULL, push INTEGER NOT NULL, PRIMARY KEY(user, type)
);
CREATE TABLE push_keys(id INTEGER PRIMARY KEY CHECK(id=1), public TEXT NOT NULL, private TEXT NOT NULL);
CREATE TABLE push_subscriptions(
  endpoint TEXT PRIMARY KEY, user TEXT NOT NULL, session TEXT NOT NULL, p256dh TEXT NOT NULL,
  auth TEXT NOT NULL, created_at INTEGER NOT NULL
);
PRAGMA user_version = 20;
COMMIT;`;

// How long one that needs nothing stays in the inbox after being seen.
const INBOX_MS = 24 * 3600 * 1000;
const KEEP_MS = 90 * 24 * 3600 * 1000;
const MAX_SNOOZE_MS = 366 * 24 * 3600 * 1000;
const fail = (message, status = 400) => Object.assign(new Error(message), { status });

class Notifications {
  // `changed(userIds)` is told whose list to refresh, `push(notification)` which
  // ones deserve a push message. `defaults(user, type)` is what someone gets
  // before choosing.
  constructor(db, { changed = () => {}, push = () => {}, defaults = () => ({ bell: true, push: true }) } = {}) {
    Object.assign(this, { db, changed, push, defaults });
    // Older ones only led to the page, not to the item on it.
    db.exec(`UPDATE notifications SET link='#jobs/print/'||substr(key,5) WHERE type='print.finished' AND link='#jobs';
      UPDATE notifications SET link=link||'/spool/'||substr(key,7) WHERE type='spool.low' AND link LIKE '#control/%' AND link NOT LIKE '%/spool/%'`);
  }

  prefs(user) {
    const saved = new Map(this.db.prepare('SELECT type,bell,push FROM notification_prefs WHERE user=?').all(user).map((r) => [r.type, r]));
    return TYPES.map((type) => {
      const own = saved.get(type), standard = this.defaults(user, type);
      return { type, bell: own ? !!own.bell : standard.bell, push: own ? !!own.push : standard.push, standard };
    });
  }
  // Only what differs from the defaults is kept, so the rest follows the role.
  setPrefs(user, list) {
    if (!Array.isArray(list) || list.some((p) => !TYPES.includes(p?.type) || typeof p.bell !== 'boolean' || typeof p.push !== 'boolean'))
      throw fail('Invalid notification settings');
    const save = this.db.prepare('INSERT OR REPLACE INTO notification_prefs VALUES (?,?,?,?)');
    const follow = this.db.prepare('DELETE FROM notification_prefs WHERE user=? AND type=?');
    for (const p of list) {
      const standard = this.defaults(user, p.type);
      if (p.bell === standard.bell && p.push === standard.push) follow.run(user, p.type);
      else save.run(user, p.type, Number(p.bell), Number(p.push));
    }
    return this.prefs(user);
  }
  wants(user, type) {
    return this.prefs(user).find((p) => p.type === type);
  }

  // One notification per person and `key`. A new `stage` brings it back as
  // unseen; repeating the current one changes nothing.
  raise({ key, type, stage, params, link, printer = null, action = false }, users, now = Date.now()) {
    const wanted = users.filter((user) => this.wants(user, type).bell);
    const touched = [], pushes = [];
    // Someone who is no longer concerned (other recipients chosen) stops seeing it.
    for (const row of this.db.prepare('SELECT id,user FROM notifications WHERE key=? AND resolved_at IS NULL').all(key))
      if (!users.includes(row.user)) {
        this.db.prepare('DELETE FROM notifications WHERE id=?').run(row.id);
        touched.push(row.user);
      }
    for (const user of wanted) {
      const old = this.db.prepare('SELECT * FROM notifications WHERE user=? AND key=?').get(user, key);
      if (old && old.stage === stage && !old.resolved_at) continue;
      if (old)
        this.db
          .prepare(
            `UPDATE notifications SET type=?,stage=?,printer=?,params=?,link=?,action=?,updated_at=?,read_at=NULL,resolved_at=NULL,archived_at=NULL WHERE id=?`
          )
          .run(type, stage, printer, JSON.stringify(params), link, Number(action), now, old.id);
      else
        this.db
          .prepare('INSERT INTO notifications(user,key,type,stage,printer,params,link,action,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
          .run(user, key, type, stage, printer, JSON.stringify(params), link, Number(action), now, now);
      touched.push(user);
      if (!old?.snoozed_until) pushes.push(this.find(user, key));
    }
    this.tell(touched);
    pushes.forEach((n) => this.push(n));
  }
  // The cause was dealt with, by anyone. Nothing is left to do, so it's archived.
  resolve(key, now = Date.now()) {
    const rows = this.db.prepare('SELECT user FROM notifications WHERE key=? AND resolved_at IS NULL').all(key);
    this.db
      .prepare('UPDATE notifications SET resolved_at=?,read_at=COALESCE(read_at,?),archived_at=COALESCE(archived_at,?),snoozed_until=NULL WHERE key=? AND resolved_at IS NULL')
      .run(now, now, now, key);
    this.tell(rows.map((r) => r.user));
  }
  // Snoozed ones come back as unseen once their time is up.
  wake(now = Date.now()) {
    const rows = this.db.prepare('SELECT * FROM notifications WHERE snoozed_until<=?').all(now);
    this.db.prepare('UPDATE notifications SET snoozed_until=NULL,read_at=NULL WHERE snoozed_until<=?').run(now);
    this.tell(rows.map((r) => r.user));
    rows.forEach((row) => this.push(this.view({ ...row, snoozed_until: null, read_at: null })));
  }
  // Keeps the inbox short: what needs nothing is archived a day after being seen.
  tidy(now = Date.now()) {
    const old = 'archived_at IS NULL AND snoozed_until IS NULL AND (action=0 OR resolved_at IS NOT NULL) AND read_at<=?';
    const rows = this.db.prepare(`SELECT DISTINCT user FROM notifications WHERE ${old}`).all(now - INBOX_MS);
    if (!rows.length) return;
    this.db.prepare(`UPDATE notifications SET archived_at=? WHERE ${old}`).run(now, now - INBOX_MS);
    this.tell(rows.map((r) => r.user));
  }
  purge(now = Date.now()) {
    this.db
      .prepare(
        `DELETE FROM notifications WHERE updated_at<? AND snoozed_until IS NULL AND (action=0 OR resolved_at IS NOT NULL)
         AND (read_at IS NOT NULL OR archived_at IS NOT NULL)`
      )
      .run(now - KEEP_MS);
  }
  tell(users) {
    if (users.length) this.changed([...new Set(users)]);
  }

  view(row) {
    return {
      id: row.id, user: row.user, type: row.type, printer: row.printer, params: JSON.parse(row.params), link: row.link,
      at: row.updated_at, read: !!row.read_at, pending: !!row.action && !row.resolved_at, resolved: !!row.resolved_at,
      archived: !!row.archived_at, snoozedUntil: row.snoozed_until,
    };
  }
  // Keys of a type that are still going on, to pick up after a restart.
  open(type) {
    return this.db.prepare('SELECT DISTINCT key FROM notifications WHERE type=? AND resolved_at IS NULL').all(type).map((r) => r.key);
  }
  find(user, key) {
    return this.view(this.db.prepare('SELECT * FROM notifications WHERE user=? AND key=?').get(user, key));
  }
  // `visible` drops what the person may no longer see.
  list(user, filter, visible) {
    const rows = this.db
      .prepare('SELECT * FROM notifications WHERE user=? ORDER BY updated_at DESC,id DESC')
      .all(user)
      .map((row) => this.view(row))
      .filter(visible);
    const filters = {
      inbox: (n) => !n.archived && !n.snoozedUntil,
      pending: (n) => n.pending,
      snoozed: (n) => !!n.snoozedUntil && !n.archived,
      archived: (n) => n.archived,
    };
    if (!Object.hasOwn(filters, filter)) throw fail('Invalid filter');
    // What needs the person comes first.
    if (filter === 'inbox') rows.sort((a, b) => b.pending - a.pending);
    const inbox = rows.filter(filters.inbox);
    return {
      unread: inbox.filter((n) => !n.read).length,
      pending: rows.filter(filters.pending).length,
      snoozed: rows.filter(filters.snoozed).length,
      items: rows.filter(filters[filter]).slice(0, 100).map(({ user: _, ...n }) => n),
    };
  }
  act(user, id, { action, until }, now = Date.now()) {
    if (action === 'mute') return this.mute(user, id, now);
    const changes = {
      archive: ['read_at=COALESCE(read_at,?),snoozed_until=NULL,archived_at=?', now, now],
      // Back as it was: unseen while it needs an action, or with another day.
      unarchive: ['read_at=CASE WHEN action=1 AND resolved_at IS NULL THEN NULL ELSE ? END,archived_at=NULL', now],
      snooze: ['snoozed_until=?,archived_at=NULL', until],
      unsnooze: ['snoozed_until=?', null],
    };
    if (typeof action !== 'string' || !Object.hasOwn(changes, action)) throw fail('Invalid notification action');
    if (action === 'snooze' && (!Number.isSafeInteger(until) || until <= now || until > now + MAX_SNOOZE_MS))
      throw fail('Choose a later time');
    const [set, ...values] = changes[action];
    const done = this.db.prepare(`UPDATE notifications SET ${set} WHERE id=? AND user=?`).run(...values, id, user);
    if (!done.changes) throw fail('Not found', 404);
    this.tell([user]);
  }
  // Turns off this kind of news, bell and push, and archives what came of it.
  mute(user, id, now = Date.now()) {
    const row = this.db.prepare('SELECT type FROM notifications WHERE id=? AND user=?').get(id, user);
    if (!row) throw fail('Not found', 404);
    this.setPrefs(user, [{ type: row.type, bell: false, push: false }]);
    this.db
      .prepare('UPDATE notifications SET read_at=COALESCE(read_at,?),snoozed_until=NULL,archived_at=COALESCE(archived_at,?) WHERE user=? AND type=?')
      .run(now, now, user, row.type);
    this.tell([user]);
  }
  // The ones shown to the person, `items` being their id and time. What needs an
  // action isn't seen just by showing it, nor is news that came in since.
  seen(user, items, now = Date.now()) {
    if (!Array.isArray(items) || items.length > 1000 || items.some((n) => !Number.isSafeInteger(n?.id) || !Number.isSafeInteger(n.at)))
      throw fail('Invalid notification action');
    const mark = this.db.prepare(
      `UPDATE notifications SET read_at=? WHERE id=? AND user=? AND updated_at<=? AND read_at IS NULL
       AND (action=0 OR resolved_at IS NOT NULL) AND archived_at IS NULL AND snoozed_until IS NULL`
    );
    let changes = 0;
    for (const { id, at } of items) changes += Number(mark.run(now, id, user, at).changes);
    if (changes) this.tell([user]);
  }
  forget(user) {
    for (const table of ['notifications', 'notification_prefs', 'push_subscriptions'])
      this.db.prepare(`DELETE FROM ${table} WHERE user=?`).run(user);
  }
}

module.exports = { Notifications, TYPES, migration };

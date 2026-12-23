// Users, sessions and sign-in, persisted in data/auth.json. Passwords are
// stored as scrypt hashes; session tokens only as SHA-256 hashes, so the file
// alone can't be used to sign in.
//
// A role is a starting set of permissions (see permissions.js). A user follows
// their role until someone customizes them, which stores `permissions`.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');
const { writePrivate, keepPrivate } = require('./private-file');
const { ROLES, PRESETS, effective, can, canAny, normalize, same, routeClaims } = require('./permissions');

const SESSION_DAYS = 30;
const SHORT_SESSION_MS = 12 * 3600 * 1000; // "keep me signed in" off
const USERNAME = /^(?=.{3,32}$)[a-z._-]+(?:-[0-9a-f]{2})?$/;
const MIN_PASSWORD = 8;
const MAX_QUOTA_MB = 10 * 1024 * 1024; // 10 TB
const LOCALES = ['en', 'pt-BR'];

const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
const SCRYPT = { N: 16384, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };
const hashPassword = (password, salt) => new Promise((resolve, reject) => {
  crypto.scrypt(String(password).normalize('NFKC'), salt, 64, SCRYPT, (err, key) => (err ? reject(err) : resolve(key.toString('hex'))));
});

function checkPassword(pw) {
  if (typeof pw !== 'string' || pw.length < MIN_PASSWORD) throw new Error(`Password must be at least ${MIN_PASSWORD} characters`);
  if (pw.length > 200) throw new Error('Password is too long');
}
function checkUsername(name) {
  const u = String(name || '').trim().toLowerCase();
  if (!USERNAME.test(u)) throw new Error('Username must be 3–32 characters: lowercase letters, . _ -, optionally followed by a two-character hexadecimal suffix');
  return u;
}

function checkName(name) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) throw new Error('Name must be 1–100 characters');
  return name.trim();
}

class AuthStore extends EventEmitter {
  constructor(dataDir) {
    super();
    this.file = path.join(dataDir, 'auth.json');
    keepPrivate(this.file, `${this.file}.tmp`);
    const saved = fs.existsSync(this.file) ? JSON.parse(fs.readFileSync(this.file, 'utf8')) : {};
    this.users = saved.users || [];
    this.sessions = saved.sessions || [];
    this.failures = new Map(); // key -> { count, until }
    this.setupCode = null;
    // Replaced by the server to log each change in the same step as saving it.
    this.audit = (_entry, save) => save();
    this.prune();
  }

  save() {
    writePrivate(this.file, JSON.stringify({ users: this.users, sessions: this.sessions }, null, 1));
  }

  // ---- First run --------------------------------------------------------------

  needsSetup() { return this.users.length === 0; }

  // A one-time code printed in the server log, so only someone who can read the
  // log (the person running the hub) can create the first admin.
  issueSetupCode() {
    if (!this.needsSetup()) return null;
    if (!this.setupCode) this.setupCode = crypto.randomBytes(5).toString('hex').toUpperCase().replace(/(.{5})/, '$1-');
    return this.setupCode;
  }

  async setup({ code, username, password, name }, ip) {
    if (!this.needsSetup()) throw new Error('Setup is already done');
    const keys = [`setup:${ip}`];
    if (this.throttled(keys)) throw Object.assign(new Error('Too many wrong setup codes. Try again in 15 minutes.'), { status: 429 });
    const want = Buffer.from(String(this.setupCode || ''));
    const got = Buffer.from(String(code || '').trim().toUpperCase());
    if (!this.setupCode || want.length !== got.length || !crypto.timingSafeEqual(want, got)) {
      this.fail(keys);
      throw new Error('Wrong setup code. It is printed in the hub\'s log.');
    }
    if (this.settingUp) throw new Error('Setup is already in progress');
    this.settingUp = true;
    try {
      const user = await this.createUser({ username, password, name, role: 'admin' });
      this.setupCode = null;
      return user;
    } finally {
      this.settingUp = false;
    }
  }

  // ---- Users --------------------------------------------------------------------

  publicUser(u) { return u && { id: u.id, username: u.username, name: u.name || u.username, avatarUrl: u.avatarVersion ? '/api/auth/avatar/' + u.id + '?v=' + u.avatarVersion : null, role: u.role, partner: u.partner === true && u.role !== 'viewer', permissions: effective(u), customized: !!u.permissions, locale: u.locale || 'en', quotaMb: u.quotaMb ?? null, createdAt: u.createdAt, lastLoginAt: u.lastLoginAt || null }; }
  setAvatar(id, photo) {
    const user = this.getUser(id);
    if (photo !== null && (typeof photo !== 'string' || photo.length > 90000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(photo)))
      throw Object.assign(new Error('Invalid profile photo'), { status: 400 });
    if (photo !== null) {
      const bytes = Buffer.from(photo, 'base64');
      if (bytes.length < 4 || bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length - 2) !== 0xffd9)
        throw Object.assign(new Error('Invalid profile photo'), { status: 400 });
    }
    user.avatar = photo;
    user.avatarVersion = photo ? crypto.randomUUID() : null;
    this.save();
    return this.publicUser(user);
  }
  setLocale(userId, locale) {
    if (!LOCALES.includes(locale)) throw Object.assign(new Error('Unsupported language'), { status: 400 });
    const user = this.getUser(userId);
    if (!user) throw new Error('Unknown user');
    user.locale = locale;
    this.save();
    return this.publicUser(user);
  }
  listUsers() { return this.users.map((u) => this.publicUser(u)); }
  getUser(id) { return this.users.find((u) => u.id === id); }

  // Saves a change to someone's access, or puts everything back if it can't.
  // For an existing account, `action` in the log follows what really changed.
  commitAccess(action, user, actor, apply) {
    const access = (u) => ({ username: u.username, role: u.role, ...effective(u) });
    const users = this.users, copy = { ...user };
    const before = users.includes(user) ? access(user) : null;
    try {
      apply();
      if (before && can(copy, 'permissions:manage') && !this.users.some((u) => can(u, 'permissions:manage')))
        throw new Error('At least one account must be able to manage permissions');
      const after = this.users.includes(user) ? access(user) : null;
      let what = action;
      if (before && after) {
        what = before.role !== after.role ? 'role' : !same(before, after) ? 'permissions' : before.username !== after.username ? 'rename' : null;
      }
      const entry = { action: what, actor: actor?.user || (before ? null : user), target: user, before, after };
      if (what) this.audit(entry, () => this.save());
      else this.save();
    } catch (err) {
      this.users = users;
      for (const key of Object.keys(user)) delete user[key];
      Object.assign(user, copy);
      throw err;
    }
  }

  // A set equal to the role's preset is not stored, so the user follows the role.
  setPermissions(user, permissions) {
    if (!permissions || same(permissions, PRESETS[user.role])) delete user.permissions;
    else user.permissions = permissions;
  }

  // A removed printer's id must not give access to a later printer that reuses it.
  forgetPrinter(id, actor) {
    for (const user of this.users) {
      const list = user.permissions?.printers;
      if (!Array.isArray(list) || !list.includes(id)) continue;
      const permissions = { ...user.permissions, printers: list.filter((p) => p !== id) };
      this.commitAccess('update', user, actor, () => this.setPermissions(user, permissions));
      this.emit('change', user.id);
    }
  }

  async createUser({ username, password, name: fullName, role = 'operator', partner = false, permissions = null }, actor) {
    const name = checkUsername(username);
    if (this.users.some((u) => u.username === name)) throw new Error('That username is taken');
    if (!ROLES.includes(role)) throw new Error('Unknown role');
    const custom = permissions && normalize(permissions);
    if (typeof partner !== 'boolean' || (partner && role === 'viewer')) throw new Error('Invalid partner role');
    checkPassword(password);
    const salt = crypto.randomBytes(16).toString('hex');
    const user = { id: crypto.randomUUID(), username: name, ...(fullName === undefined ? {} : { name: checkName(fullName) }), role, partner, salt, hash: await hashPassword(password, salt), createdAt: Date.now() };
    // Hashing takes a moment; someone may have taken the name meanwhile.
    if (this.users.some((u) => u.username === name)) throw new Error('That username is taken');
    this.setPermissions(user, custom);
    this.commitAccess('create', user, actor, () => { this.users = [...this.users, user]; });
    return this.publicUser(user);
  }

  // `quotaMb` limits their library; null lifts the limit.
  // `permissions` replaces the user's set; null goes back to the role's preset.
  // Changing only the role also goes back to the preset.
  async updateUser(id, { username, name: fullName, locale, role, password, partner, permissions, quotaMb }, actor) {
    const user = this.getUser(id);
    if (!user) throw new Error('Unknown user');
    const name = username === undefined || username === user.username ? user.username : checkUsername(username);
    const displayName = fullName === undefined ? undefined : checkName(fullName);
    const free = () => { if (this.users.some((u) => u !== user && u.username === name)) throw new Error('That username is taken'); };
    free();
    if (locale !== undefined && !LOCALES.includes(locale)) throw new Error('Unsupported language');
    if (quotaMb != null && (!Number.isInteger(quotaMb) || quotaMb < 1 || quotaMb > MAX_QUOTA_MB)) throw new Error('The library limit must be a whole number of MB, at least 1');
    if (partner !== undefined && typeof partner !== 'boolean') throw new Error('Invalid partner role');
    const nextPartner = partner ?? (role === 'viewer' ? false : !!user.partner);
    if (nextPartner && (role ?? user.role) === 'viewer') throw new Error('Invalid partner role');
    if (password != null) checkPassword(password);
    if (role != null && !ROLES.includes(role)) throw new Error('Unknown role');
    const custom = permissions && normalize(permissions);
    const salt = password != null && crypto.randomBytes(16).toString('hex');
    const hash = salt && (await hashPassword(password, salt));
    if (this.getUser(id) !== user) throw new Error('Unknown user');
    free(); // hashing takes a moment
    this.commitAccess('update', user, actor, () => {
      user.username = name;
      if (displayName !== undefined) user.name = displayName;
      if (locale !== undefined) user.locale = locale;
      if (quotaMb === null) delete user.quotaMb;
      else if (quotaMb !== undefined) user.quotaMb = quotaMb;
      const changedRole = role != null && role !== user.role;
      if (role != null) user.role = role;
      if (permissions !== undefined || changedRole) this.setPermissions(user, custom);
      user.partner = nextPartner;
      if (salt) Object.assign(user, { salt, hash });
    });
    if (salt) {
      // A reset signs the user out everywhere (except the admin doing it to themself).
      this.revokeWhere((s) => s.userId === id && s.id !== actor?.sessionId);
      this.save();
    }
    this.emit('change', id);
    return this.publicUser(user);
  }

  deleteUser(id, actor) {
    const user = this.getUser(id);
    if (!user) throw new Error('Unknown user');
    if (id === actor?.user.id) throw new Error('You can\'t delete your own account');
    this.commitAccess('delete', user, actor, () => { this.users = this.users.filter((u) => u !== user); });
    this.revokeWhere((s) => s.userId === id);
    this.save();
  }

  async changeOwnPassword(ctx, current, next) {
    const user = this.getUser(ctx.user.id);
    if (!(await this.verify(user, current))) throw new Error('Current password is wrong');
    checkPassword(next);
    user.salt = crypto.randomBytes(16).toString('hex');
    user.hash = await hashPassword(next, user.salt);
    this.revokeWhere((s) => s.userId === user.id && s.id !== ctx.sessionId);
    this.save();
  }

  async verify(user, password) {
    if (!user || typeof password !== 'string') return false;
    const hash = Buffer.from(await hashPassword(password, user.salt), 'hex');
    return crypto.timingSafeEqual(hash, Buffer.from(user.hash, 'hex'));
  }

  // ---- Sign-in --------------------------------------------------------------------

  // Locks an address out for 15 minutes after 8 wrong passwords. Counting per
  // username as well would let anyone lock a known account out.
  throttled(keys) {
    const now = Date.now();
    return keys.some((k) => { const f = this.failures.get(k); return f && f.until > now; });
  }
  fail(keys) {
    const now = Date.now();
    // Old entries go, so the list can't grow without end.
    for (const [k, f] of this.failures) if (f.until < now && now - f.at > 15 * 60 * 1000) this.failures.delete(k);
    for (const k of keys) {
      const f = this.failures.get(k) || { count: 0, until: 0 };
      f.count++;
      f.at = now;
      if (f.count >= 8) { f.until = now + 15 * 60 * 1000; f.count = 0; }
      this.failures.set(k, f);
    }
  }

  async login({ username, password, remember }, { ip, userAgent }) {
    const name = String(username || '').trim().toLowerCase();
    const keys = [`ip:${ip}`];
    if (this.throttled(keys)) throw Object.assign(new Error('Too many failed sign-ins. Try again in 15 minutes.'), { status: 429 });
    const user = this.users.find((u) => u.username === name);
    // Hash even for unknown users so timing doesn't reveal which usernames exist.
    const ok = user ? await this.verify(user, password) : (await hashPassword(String(password || ''), 'x'), false);
    if (!ok) {
      this.fail(keys);
      throw Object.assign(new Error('Wrong username or password'), { status: 401 });
    }
    for (const k of keys) this.failures.delete(k);
    const first = !user.lastLoginAt;
    user.lastLoginAt = Date.now();
    return { ...this.createSession(user, { remember: remember !== false, ip, userAgent }), first };
  }

  createSession(user, { remember, ip, userAgent }) {
    const token = crypto.randomBytes(32).toString('base64url');
    const now = Date.now();
    const ttl = remember ? SESSION_DAYS * 86400 * 1000 : SHORT_SESSION_MS;
    const session = {
      id: crypto.randomUUID(), tokenHash: sha256(token), userId: user.id, remember: !!remember,
      createdAt: now, lastSeen: now, expiresAt: now + ttl, ip, userAgent: String(userAgent || '').slice(0, 200),
    };
    this.sessions.push(session);
    this.save();
    return { token, session, maxAge: remember ? Math.round(ttl / 1000) : null };
  }

  // The signed-in user for a session token, or null. Sliding expiry: use keeps
  // a session alive (saved at most every 10 minutes).
  resolve(token) {
    if (!token) return null;
    const h = sha256(token);
    const s = this.sessions.find((x) => x.tokenHash === h);
    if (!s) return null;
    const now = Date.now();
    if (s.expiresAt < now) { this.revokeWhere((x) => x === s); this.save(); return null; }
    const user = this.getUser(s.userId);
    if (!user) return null;
    if (now - s.lastSeen > 10 * 60 * 1000) {
      s.lastSeen = now;
      s.expiresAt = now + (s.remember ? SESSION_DAYS * 86400 * 1000 : SHORT_SESSION_MS);
      this.save();
    }
    return { user: this.publicUser(user), sessionId: s.id };
  }

  listSessions(userId, currentId) {
    return this.sessions.filter((s) => s.userId === userId).map((s) => ({
      id: s.id, createdAt: s.createdAt, lastSeen: s.lastSeen, ip: s.ip, userAgent: s.userAgent, current: s.id === currentId,
    })).sort((a, b) => b.lastSeen - a.lastSeen);
  }

  revoke(userId, sessionId) {
    const n = this.revokeWhere((s) => s.userId === userId && s.id === sessionId);
    if (!n) throw new Error('Unknown session');
    this.save();
  }

  revokeOthers(ctx) {
    this.revokeWhere((s) => s.userId === ctx.user.id && s.id !== ctx.sessionId);
    this.save();
  }

  logout(ctx) {
    this.revokeWhere((s) => s.id === ctx.sessionId);
    this.save();
  }

  // Removes sessions and tells the server, which closes their live streams.
  revokeWhere(pred) {
    const gone = this.sessions.filter(pred);
    if (!gone.length) return 0;
    this.sessions = this.sessions.filter((s) => !gone.includes(s));
    this.emit('revoked', gone.map((s) => s.id));
    return gone.length;
  }

  prune() {
    const now = Date.now();
    if (this.revokeWhere((s) => s.expiresAt < now || !this.getUser(s.userId))) this.save();
  }
}

// Whether a user may call a route at all. Handlers narrow it down to their own
// records and the printers they were given.
function allowed(user, method, pathname) {
  // "/api//users" reaches the same route as "/api/users".
  const claims = routeClaims(method, pathname.split('/').filter(Boolean).slice(1));
  return !!claims && (!claims.length || canAny(user, claims));
}

module.exports = { AuthStore, ROLES, allowed };

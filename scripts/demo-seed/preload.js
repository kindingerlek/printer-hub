// Seeding only: loaded into the hub that reset.sh starts, never into a normal one.
// The hub gets a clock that moves only when the story moves it, so every run
// stamps the same times, plus simulated prints that take the file's own time.
const { isMainThread } = require('node:worker_threads');
if (isMainThread && process.argv[1]?.endsWith('server.js')) {
  const http = require('node:http');
  const Real = Date;
  const DAY = 864e5;
  // Starts 60 days back, at midnight UTC, and only moves forward.
  let time = Math.floor(Real.now() / DAY) * DAY - 60 * DAY;
  const now = () => time;
  global.Date = new Proxy(Real, {
    construct: (t, a, n) => Reflect.construct(t, a.length ? a : [now()], n === global.Date ? t : n),
    apply: () => new Real(now()).toString(),
    get: (t, k) => (k === 'now' ? now : Reflect.get(t, k)),
  });

  // Cents left over from a split go by account id, so those repeat too. Tokens,
  // salts and setup codes come from randomBytes and stay random.
  const crypto = require('node:crypto');
  let ids = 0;
  crypto.randomUUID = () => {
    const h = crypto.createHash('sha256').update(`printer-hub-demo-${ids++}`).digest('hex');
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };

  // Periodic checks run when the clock moves, not whenever real time says so.
  // The disk check is left out: it's about this machine, not about the story.
  const sweeps = [], { setInterval: every, setTimeout: later } = global;
  const idle = () => { const t = every(() => {}, 2 ** 30); t.unref(); return t; };
  global.setInterval = (fn, ms, ...args) => {
    if (fn.name === 'checkDisk') return idle();
    if (String(fn).includes('checkMaintenance()')) { sweeps.push(fn); return idle(); }
    return every(fn, ms, ...args);
  };
  global.setTimeout = Object.assign((fn, ms, ...args) => (fn.name === 'checkDisk' ? idle() : later(fn, ms, ...args)), later);

  // Each change made through the hub takes one second, which keeps lists in order.
  const { emit } = http.Server.prototype;
  let control = null;
  http.Server.prototype.emit = function (event, req, ...rest) {
    if (event === 'request' && this !== control && !['GET', 'HEAD'].includes(req.method)) time += 1000;
    return emit.call(this, event, req, ...rest);
  };

  // Demo accounts have a 6-digit PIN. The hub itself keeps its longer minimum.
  const Module = require('node:module'), { _compile } = Module.prototype;
  Module.prototype._compile = function (code, file) {
    if (file === '/app/lib/auth.js') {
      const relaxed = code.replace(/^const MIN_PASSWORD = \d+;/m, 'const MIN_PASSWORD = 6;');
      if (relaxed === code) throw new Error('Seeding: MIN_PASSWORD not found in lib/auth.js');
      code = relaxed;
    }
    return _compile.call(this, code, file);
  };

  // What the story controls: the clock and where a print waits. It can also read
  // the database, never write to it.
  const holds = new Map(); // printer -> progress at which its print waits
  control = http.createServer(async (req, res) => {
    try {
      let text = '';
      for await (const chunk of req) text += chunk;
      const body = text ? JSON.parse(text) : {};
      let result = {};
      if (req.url === '/clock') {
        if (body.to !== undefined) {
          if (body.to < time) throw new Error(`The story went back in time: ${new Real(body.to).toISOString()} is before ${new Real(time).toISOString()}`);
          time = body.to;
          for (const sweep of sweeps) sweep();
        }
        result = { now: time };
      } else if (req.url === '/hold') {
        if (body.progress == null) holds.delete(body.printer);
        else holds.set(body.printer, body.progress);
      } else if (req.url === '/sql') {
        const { DatabaseSync } = require('node:sqlite');
        const db = new DatabaseSync('/data/kobra-x.sqlite', { readOnly: true });
        try {
          result = { rows: db.prepare(body.sql).all(...(body.params || [])) };
        } finally { db.close(); }
      } else throw new Error('Unknown control');
      res.end(JSON.stringify(result));
    } catch (err) {
      res.statusCode = 400;
      res.end(JSON.stringify({ error: err.message }));
    }
  });
  control.listen(3999);

  const { MockDriver } = require('/app/drivers/mock.js');
  const info = new Map(), { start, tick, upload, printOptions } = MockDriver.prototype;
  const base = Object.getPrototypeOf(MockDriver.prototype).update;
  // Idle and fast while seeding.
  MockDriver.prototype.start = function () {
    this.pollIntervalMs = 10;
    Object.assign(this.sim, { status: 'idle', progress: 0, file: null });
    return start.call(this);
  };
  MockDriver.prototype.tick = function () {
    const hold = holds.get(this.cfg.id), step = 0.4 * (this.cfg.speed || 1);
    if (hold != null && this.sim.status === 'printing' && this.sim.progress + step > hold) this.sim.progress = hold - step;
    return tick.call(this);
  };
  MockDriver.prototype.upload = function (name, data) {
    const s = data.toString('latin1'), m = /estimated printing time[^=]*= (?:(\d+)h )?(\d+)m/.exec(s);
    if (m) info.set(name, { est: (Number(m[1] || 0) * 60 + Number(m[2])) * 60, grams: Number(/total filament used \[g\] = ([\d.]+)/.exec(s)?.[1] || 20),
      weights: (/^; filament used \[g\] = (.+)$/m.exec(s)?.[1] || '').split(',').map(Number) });
    return upload.call(this, name, data);
  };
  // The simulator quotes the same weights for every file; use the file's own.
  MockDriver.prototype.printOptions = async function (name) {
    const options = await printOptions.call(this, name), weights = info.get(name)?.weights;
    if (weights) options.colors.forEach((color, i) => { color.grams = weights[i] ?? 0; });
    return options;
  };
  MockDriver.prototype.update = function (patch) {
    const j = patch.job;
    if (j) {
      const i = info.get(j.file) || { est: 5400, grams: 20 };
      const p = this.sim.progress / 100, prep = patch.status === 'preparing';
      const elapsed = Math.round(p * i.est);
      if (elapsed > (this.seen || 0)) time += (elapsed - (this.seen || 0)) * 1000;
      this.seen = elapsed;
      j.grams = i.grams;
      if (!prep) { j.elapsed = elapsed; j.remaining = i.est - elapsed; }
      if (j.filamentTelemetry) Object.assign(j.filamentTelemetry, { observedAt: now(), slotObservedAt: now(), lengthMm: Math.round(p * i.grams * 335) });
    } else this.seen = 0;
    return base.call(this, patch);
  };
}

// Seeding only: a movable clock, and simulated prints that take the file's own time.
const { isMainThread } = require('node:worker_threads');
if (isMainThread && process.argv[1]?.endsWith('server.js')) {
  const Real = Date; let offset = -60 * 864e5; // starts in the past and only moves forward
  const now = () => Real.now() + offset;
  global.Date = new Proxy(Real, {
    construct: (t, a, n) => Reflect.construct(t, a.length ? a : [now()], n === global.Date ? t : n),
    apply: () => new Real(now()).toString(),
    get: (t, k) => (k === 'now' ? now : Reflect.get(t, k)),
  });
  require('node:http').createServer((req, res) => {
    const t = Number(new URL(req.url, 'http://x').searchParams.get('t'));
    if (t) offset = Math.max(offset, t - Real.now());
    res.end(String(now()));
  }).listen(3999, '127.0.0.1');
  // Demo accounts may have a 6-digit PIN. The hub itself keeps its longer minimum.
  const Module = require('node:module'), { _compile } = Module.prototype;
  Module.prototype._compile = function (code, file) {
    if (file === '/app/lib/auth.js') {
      const relaxed = code.replace(/^const MIN_PASSWORD = \d+;/m, 'const MIN_PASSWORD = 6;');
      if (relaxed === code) throw new Error('Seeding: MIN_PASSWORD not found in lib/auth.js');
      code = relaxed;
    }
    return _compile.call(this, code, file);
  };
  const { MockDriver } = require('/app/drivers/mock.js');
  const info = new Map(), { upload, printOptions } = MockDriver.prototype, base = Object.getPrototypeOf(MockDriver.prototype).update;
  // Idle and fast while seeding; the saved settings stay those of config.demo.json.
  const { start } = MockDriver.prototype;
  MockDriver.prototype.start = function () {
    this.pollIntervalMs = 25;
    Object.assign(this.sim, { status: 'idle', progress: 0, file: null });
    return start.call(this);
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
      if (elapsed > (this.seen || 0)) offset += (elapsed - (this.seen || 0)) * 1000;
      this.seen = elapsed;
      j.grams = i.grams;
      if (!prep) { j.elapsed = elapsed; j.remaining = i.est - elapsed; }
      if (j.filamentTelemetry) Object.assign(j.filamentTelemetry, { observedAt: now(), slotObservedAt: now(), lengthMm: Math.round(p * i.grams * 335) });
    } else this.seen = 0;
    return base.call(this, patch);
  };
}

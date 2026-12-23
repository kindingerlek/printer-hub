// What the fullscreen camera shows about a running print, layer by layer: when
// each layer comes, the filament used by then, and pictures of the part as it
// grows. Made from the G-code when a print starts, and deleted when it ends.
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const http = require('node:http');
const https = require('node:https');
const { pipeline } = require('node:stream/promises');
const { Transform } = require('node:stream');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');
const { bakeModel } = require('./gcode-model');
const { Bounds, Raster, hex, png } = require('../slicer/thumbnail');

const LAYER = /^;\s*(?:LAYER_CHANGE|CHANGE_LAYER|LAYER:\s*-?\d+)\s*$/i;
const MAX_FRAMES = 300; // more than this many steps can't be told apart at this size
const WIDTH = 320;
const HEIGHT = 240;
const MAX_BYTES = 512 * 1024 * 1024;
const DOWNLOAD_TRIES = 3;
const RETRY_MS = 60 * 1000;

// ---- Reading the G-code -----------------------------------------------------------

// A file's lines without holding all of it in memory.
function* fileLines(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(1024 * 1024);
    let rest = '';
    for (let n; (n = fs.readSync(fd, buf, 0, buf.length, null)) > 0;) {
      const lines = (rest + buf.latin1Slice(0, n)).split('\n');
      rest = lines.pop();
      yield* lines;
    }
    if (rest) yield rest;
  } finally {
    fs.closeSync(fd);
  }
}

// A function giving the lines from the start each time, or null if they can't be read.
function reader(file, name = file) {
  const fd = fs.openSync(file, 'r');
  const magic = Buffer.alloc(4);
  fs.readSync(fd, magic, 0, 4, 0);
  fs.closeSync(fd);
  if (magic.toString('latin1') === 'GCDE') return null; // binary G-code
  if (magic.readUInt32LE(0) !== 0x04034b50) return /\.bgcode$/i.test(name) ? null : () => fileLines(file);
  const plate = require('../slicer/imports').readPlate(file, MAX_BYTES);
  if (!plate) return null; // which plate is printing isn't known
  const text = plate.toString('latin1');
  return () => text.split('\n');
}

// "1h 23m 4s" -> seconds.
function seconds(text) {
  const units = { d: 86400, h: 3600, m: 60, s: 1 };
  let total = 0;
  for (const [, n, u] of text.matchAll(/(\d+(?:\.\d+)?)\s*([dhms])/gi)) total += Number(n) * units[u.toLowerCase()];
  return total || null;
}

// Follows the toolhead. Calls `on.layer()` where a layer starts, `on.move()` for
// every move and `on.comment()` for every comment.
function walk(lines, marked, on) {
  let x = 0, y = 0, z = 0, e = 0, f = 1500, tool = 0, top = -Infinity;
  let absXYZ = true, absE = true, feature = null;
  for (const line of lines) {
    const first = line.charCodeAt(0);
    if (first === 59) { // ';'
      const t = /^;\s*(?:TYPE|FEATURE):\s*(.+)/.exec(line);
      if (t) feature = t[1].trim().toLowerCase();
      else if (marked && LAYER.test(line)) on.layer(z);
      else on.comment?.(line, tool);
      continue;
    }
    if (first === 84) { // 'T'
      const t = /^T(\d+)/.exec(line);
      if (t && Number(t[1]) < 16) tool = Number(t[1]); // higher ones are firmware commands
      continue;
    }
    if (first === 77) { // 'M'
      if (/^M82\b/.test(line)) absE = true;
      else if (/^M83\b/.test(line)) absE = false;
      else if (/^M73\b/.test(line)) {
        const left = /\sR(\d+(?:\.\d+)?)/.exec(line);
        if (left) on.left?.(Number(left[1]) * 60);
      }
      continue;
    }
    if (first !== 71) continue; // 'G'
    const cmd = /^G(\d+)(?=\s|;|$)/.exec(line)?.[1];
    if (cmd === '90') { absXYZ = true; continue; }
    if (cmd === '91') { absXYZ = false; continue; }
    if (!['0', '1', '2', '3', '92'].includes(cmd)) continue;
    const comment = line.indexOf(';');
    const words = comment < 0 ? line : line.slice(0, comment);
    let nx = x, ny = y, nz = z, de = 0;
    for (const [, axis, value] of words.matchAll(/\s([XYZEF])(-?\d*\.?\d+)/g)) {
      const v = Number(value);
      if (cmd === '92') {
        if (axis === 'E') e = v;
        else if (axis === 'X') x = v;
        else if (axis === 'Y') y = v;
        else if (axis === 'Z') z = v;
      } else if (axis === 'X') nx = absXYZ ? v : x + v;
      else if (axis === 'Y') ny = absXYZ ? v : y + v;
      else if (axis === 'Z') nz = absXYZ ? v : z + v;
      else if (axis === 'E') { de = absE ? v - e : v; if (absE) e = v; }
      else if (v > 0) f = v;
    }
    if (cmd === '92') continue;
    const across = nx !== x || ny !== y;
    // Without layer comments, a layer starts where the nozzle first prints higher up.
    if (!marked && de > 0 && across && nz > top + 0.02) { top = nz; on.layer(nz); }
    const drawn = de > 0 && across && feature !== 'custom';
    on.move({ x, y, z, nx, ny, nz, de, tool, drawn, feature, time: (Math.hypot(nx - x, ny - y, nz - z) || Math.abs(de)) / (f / 60) });
    x = nx; y = ny; z = nz;
  }
}

const round = (n, digits) => Number(n.toFixed(digits));
const numbers = (text) => text.split(/[,;]/).map((v) => Number(v.trim()) || 0);

// Everything known per layer. In `time` and `used`, entry 0 is the start G-code
// and entry n the end of layer n; `z[n]` is the height of layer n + 1.
function readPlan(lines) {
  let marked = false;
  for (const line of lines()) if (line.charCodeAt(0) === 59 && LAYER.test(line)) { marked = true; break; }

  const ends = []; // travel time by the end of each layer
  const mm = []; // filament per tool by the end of each layer
  const z = [];
  const anchors = []; // [travel time, the slicer's own time] where the file says how far along it is
  const used = [];
  const bounds = new Bounds();
  const meta = {};
  let clock = 0, height = null, printed = null, firstLeft = null, elapsedStyle = false;
  const endLayer = () => {
    ends.push(clock);
    mm.push([...used]);
    if (ends.length > 1) z.push(printed ?? height ?? z.at(-1) ?? 0);
    printed = height = null;
  };
  walk(lines(), marked, {
    layer(at) { endLayer(); height = marked ? null : at; },
    left(s) {
      if (elapsedStyle) return;
      firstLeft ??= s;
      // Only where the number changes: that's when the minute was up.
      if (anchors.at(-1)?.[2] !== s) anchors.push([clock, firstLeft - s, s]);
    },
    comment(line) {
      let m;
      if ((m = /^;TIME_ELAPSED:([\d.]+)/.exec(line))) { // Cura, at the end of each layer
        if (!elapsedStyle) { elapsedStyle = true; anchors.length = 0; }
        anchors.push([clock, Number(m[1])]);
      } else if ((m = /^;TIME:([\d.]+)/.exec(line))) meta.total = Number(m[1]);
      else if ((m = /^; estimated printing time(?: \(normal mode\))? = (.+)/.exec(line))) meta.total ??= seconds(m[1]);
      else if ((m = /total estimated time: ([^;]+)/.exec(line))) meta.total ??= seconds(m[1]);
      else if ((m = /^; filament used \[g\] = (.+)/.exec(line))) meta.grams = numbers(m[1]);
      else if ((m = /^; filament_density\s*[=:]\s*(.+)/.exec(line))) meta.density = numbers(m[1]);
      else if ((m = /^; filament_diameter\s*[=:]\s*(.+)/.exec(line))) meta.diameter = numbers(m[1]);
      else if ((m = /^; filament_colou?r = (.+)/.exec(line))) meta.colors = m[1].split(/[;,]/).map((c) => hex(c.trim())).filter(Boolean);
    },
    move(m) {
      clock += m.time;
      if (m.de) used[m.tool] = (used[m.tool] || 0) + m.de;
      if (!m.drawn || !ends.length) return;
      printed = Math.max(printed ?? -Infinity, m.nz);
      bounds.add(m.x, m.y, m.z);
      bounds.add(m.nx, m.ny, m.nz);
    },
  });
  endLayer();
  const layers = ends.length - 1;
  if (!layers || !(clock > 0)) return null;

  // The slicer's own times where it wrote them, and travel time in between.
  const last = anchors.at(-1);
  const total = meta.total || firstLeft || (elapsedStyle && last ? last[1] : null) || clock;
  const known = [[0, 0]];
  for (const [at, time] of anchors) {
    const [pat, ptime] = known.at(-1);
    if (at > pat && at < clock && time > ptime && time < total) known.push([at, time]);
  }
  known.push([clock, total]);
  let k = 1;
  const time = ends.map((at) => {
    while (k < known.length - 1 && known[k][0] < at) k++;
    const [a, ta] = known[k - 1], [b, tb] = known[k];
    return round(ta + (tb - ta) * (b > a ? Math.min(1, (at - a) / (b - a)) : 1), 1);
  });

  // Millimeters to grams: the file's weights, else its density, else PLA's.
  const sum = mm[layers];
  const tools = Object.keys(sum).map(Number).filter((t) => sum[t] > 0);
  const totalMm = tools.reduce((n, t) => n + sum[t], 0);
  const fileGrams = (meta.grams || []).reduce((n, g) => n + g, 0);
  const own = tools.every((t) => meta.grams?.[t] > 0);
  const grams = {};
  for (const t of tools) {
    const area = Math.PI * ((meta.diameter?.[t] || meta.diameter?.[0] || 1.75) / 2) ** 2;
    const perMm = own ? meta.grams[t] / sum[t] : fileGrams ? fileGrams / totalMm : (area * (meta.density?.[t] || meta.density?.[0] || 1.24)) / 1000;
    grams[t] = mm.map((at) => round(Math.max(0, at[t] || 0) * perMm, 2));
  }
  return {
    plan: { layers, time, z: z.map((v) => round(v, 3)), used: grams, roughGrams: !fileGrams && !meta.density },
    marked, bounds, colors: meta.colors || [],
  };
}

// The part after every step of layers: picture n shows it up to layer ceil((n + 1) * layers / frames).
const frameCount = (layers) => Math.min(MAX_FRAMES, layers);
const lastLayerOf = (frame, layers, frames) => Math.ceil(((frame + 1) * layers) / frames);

function drawFrames(lines, { plan, marked, bounds, colors }, save) {
  if (!Number.isFinite(bounds.minX)) return;
  const frames = frameCount(plan.layers);
  const raster = new Raster(WIDTH, HEIGHT, bounds, colors);
  let layer = 0, frame = 0;
  const finish = () => {
    while (frame < frames && lastLayerOf(frame, plan.layers, frames) <= layer) save(frame++, png(WIDTH, HEIGHT, raster.image()));
  };
  walk(lines(), marked, {
    layer() { if (layer) finish(); layer++; },
    move(m) {
      if (!m.drawn || !layer) return;
      const flat = /surface|bridge|infill|ironing|skin|fill/.test(m.feature || '') ? 1 : 0;
      raster.segment(m.x, m.y, m.z, m.nx, m.ny, m.nz, m.tool, flat + (layer % 2) * 2);
    },
  });
  finish();
}

// A solid model for the simulator's camera (lib/gcode-model.js), as an STL file.
const bake = (lines, marked) => bakeModel((on) => walk(lines(), marked, on));

function work({ file, name, dir, model }) {
  const lines = reader(file, name);
  const read = lines && readPlan(lines);
  if (!read) return parentPort.postMessage({ plan: null });
  const drawable = Number.isFinite(read.bounds.minX);
  parentPort.postMessage({ plan: read.plan, frames: drawable ? frameCount(read.plan.layers) : 0 });
  if (model) {
    const baked = bake(lines, read.marked);
    if (baked) fs.writeFileSync(path.join(dir, 'model.stl'), baked);
    if (baked) parentPort.postMessage({ model: true });
  }
  drawFrames(lines, read, (n, data) => {
    fs.writeFileSync(path.join(dir, `${n}.png`), data);
    parentPort.postMessage({ done: n + 1 });
  });
}

// Leftovers go at the next start; failing to delete must not get in the way of a print.
function remove(target) {
  try {
    fs.rmSync(target, { recursive: true, force: true, maxRetries: 2 });
  } catch (err) {
    console.error('Could not delete layer previews:', err.message);
  }
}

// ---- Keeping them for the prints that are running -----------------------------------

// Fetches a printer's copy of a file. Gives up on anything larger than the library takes.
async function download({ url, headers, data }, out, signal) {
  if (data != null) return fs.promises.writeFile(out, data);
  const lib = url.startsWith('https') ? https : http;
  const res = await new Promise((resolve, reject) => {
    const req = lib.get(url, { headers, rejectUnauthorized: false, signal }, resolve);
    req.setTimeout(30000, () => req.destroy(new Error('Timed out')));
    req.on('error', reject);
  });
  if (res.statusCode !== 200) {
    res.destroy();
    throw new Error(`HTTP ${res.statusCode}`);
  }
  let size = 0;
  const limit = new Transform({
    transform(chunk, _encoding, done) {
      size += chunk.length;
      done(size > MAX_BYTES ? new Error('File is too large') : null, chunk);
    },
  });
  const unpack = res.headers['content-encoding'] === 'gzip' ? [zlib.createGunzip()] : [];
  await pipeline(res, ...unpack, limit, fs.createWriteStream(out), { signal });
}

class LayerPreviews {
  // `libraryFile(job)`: the hub's copy of the file as { file, name }, or null.
  constructor(dataDir, { libraryFile, retryMs = RETRY_MS }) {
    this.dir = path.join(dataDir, 'layer-previews');
    this.libraryFile = libraryFile;
    this.retryMs = retryMs;
    this.entries = new Map(); // printer id -> what is known about its print
    this.queue = Promise.resolve(); // one file at a time: it's heavy work
  }

  // Called once at startup: only the pictures of prints still running are kept.
  tidy(openJobs) {
    let names = [];
    try { names = fs.readdirSync(this.dir); } catch { return; }
    for (const name of names)
      if (!openJobs.includes(name)) remove(path.join(this.dir, name));
  }

  // Called on every printer update, with its open job if it has one.
  observe(driver, job) {
    const id = driver.cfg.id;
    let entry = this.entries.get(id);
    if (entry && entry.job !== job?.id) { this.drop(id); entry = null; }
    if (!job) return;
    if (!entry) {
      entry = { job: job.id, dir: path.join(this.dir, job.id), status: 'making', plan: null, frames: 0, done: 0, times: new Map(), layer: null, stop: new AbortController() };
      this.entries.set(id, entry);
      this.restore(entry);
      if (entry.status === 'making') this.make(entry, driver, job);
      else this.hand(entry, driver);
    }
    const layer = driver.state.online ? driver.state.job?.layer : null;
    if (layer > 0) this.mark(entry, layer);
  }

  // When a layer started. Not known for the one it was on when first seen,
  // unless that is the first.
  mark(entry, layer) {
    const seen = entry.layer;
    if (seen === layer) return;
    entry.layer = layer;
    if (seen === null && layer > 1) return;
    if (entry.times.has(layer) || layer < (seen || 0)) return;
    const at = Date.now();
    entry.times.set(layer, at);
    try {
      fs.appendFileSync(path.join(entry.dir, 'times'), `${layer} ${at}\n`);
    } catch { /* only lost if the hub restarts */ }
  }

  // After a restart of the hub, what was already made for this print.
  restore(entry) {
    fs.mkdirSync(entry.dir, { recursive: true });
    try {
      for (const line of fs.readFileSync(path.join(entry.dir, 'times'), 'utf8').split('\n')) {
        const [layer, at] = line.split(' ').map(Number);
        if (layer && at) entry.times.set(layer, at);
      }
    } catch { /* nothing recorded yet */ }
    try {
      const { plan, frames } = JSON.parse(fs.readFileSync(path.join(entry.dir, 'plan.json'), 'utf8'));
      Object.assign(entry, { plan, frames, done: frames, status: 'ready' });
    } catch { /* not finished */ }
  }

  make(entry, driver, job) {
    this.queue = this.queue.then(async () => {
      if (entry.stop.signal.aborted) return;
      try {
        const own = this.libraryFile(job);
        const file = own?.file || (await this.fetch(entry, driver, job));
        if (file && !entry.stop.signal.aborted) await this.draw(entry, file, own?.name || job.file, driver);
      } catch (err) {
        if (!entry.stop.signal.aborted) console.error(`Could not make the layer previews of ${job.file}:`, err.message);
      }
      if (entry.stop.signal.aborted) return remove(entry.dir);
      remove(path.join(entry.dir, 'source'));
      if (entry.status === 'making' && !entry.retry) entry.status = entry.plan ? 'ready' : 'none';
    });
  }

  // The printer's own copy, where it hands files out.
  async fetch(entry, driver, job) {
    const source = driver.gcodeSource(job.file);
    if (!source) return null;
    const out = path.join(entry.dir, 'source');
    entry.retry = null;
    try {
      await download(source, out, entry.stop.signal);
      return out;
    } catch (err) {
      entry.tries = (entry.tries || 0) + 1;
      if (entry.stop.signal.aborted || entry.tries >= DOWNLOAD_TRIES) throw err;
      entry.retry = setTimeout(() => { entry.retry = null; this.make(entry, driver, job); }, this.retryMs);
      entry.retry.unref();
      return null;
    }
  }

  // In a worker, as a big file would otherwise hold up the whole hub.
  // A driver with `useBaked` gets the model as soon as it's there.
  draw(entry, file, name, driver) {
    return new Promise((resolve, reject) => {
      const worker = new Worker(__filename, { workerData: { layerPreview: true, file, name, dir: entry.dir, model: !!driver.useBaked } });
      const stop = () => void worker.terminate();
      entry.stop.signal.addEventListener('abort', stop, { once: true });
      worker.on('message', (m) => {
        if (entry.stop.signal.aborted) return;
        if (m.model) this.hand(entry, driver);
        else if ('plan' in m) Object.assign(entry, { plan: m.plan, frames: m.frames || 0 });
        else entry.done = m.done;
      });
      worker.once('error', reject);
      worker.once('exit', (code) => {
        entry.stop.signal.removeEventListener('abort', stop);
        if (code === 0 && entry.plan && !entry.stop.signal.aborted) {
          entry.frames = entry.done;
          fs.writeFileSync(path.join(entry.dir, 'plan.json'), JSON.stringify({ plan: entry.plan, frames: entry.frames }));
        }
        resolve();
      });
    });
  }

  hand(entry, driver) {
    try {
      driver.useBaked?.(`baked-${entry.job}`, fs.readFileSync(path.join(entry.dir, 'model.stl')));
    } catch (err) {
      if (err.code !== 'ENOENT') console.error('Could not use the baked model:', err.message);
    }
  }

  drop(printerId) {
    const entry = this.entries.get(printerId);
    if (!entry) return;
    this.entries.delete(printerId);
    clearTimeout(entry.retry);
    entry.stop.abort();
    remove(entry.dir);
  }

  // For the browser. A plan with another number of layers than the printer
  // reports is of another file with the same name, so it isn't shown.
  view(printerId, totalLayers) {
    const entry = this.entries.get(printerId);
    if (!entry) return null;
    const other = entry.plan && totalLayers > 0 && Math.abs(entry.plan.layers - totalLayers) > 1;
    return {
      job: entry.job,
      status: other ? 'none' : entry.status,
      plan: other ? null : entry.plan,
      frames: other ? 0 : entry.frames,
      done: other ? 0 : entry.done,
      times: [...entry.times],
    };
  }

  framePath(printerId, job, frame) {
    const entry = this.entries.get(printerId);
    if (!entry || entry.job !== job || !/^\d+$/.test(frame) || Number(frame) >= entry.done) return null;
    return path.join(entry.dir, `${Number(frame)}.png`);
  }
}

if (!isMainThread && workerData?.layerPreview && require.main === module) work(workerData);

module.exports = { LayerPreviews, readPlan, bake, drawFrames, reader };

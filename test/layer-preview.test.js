// The fullscreen camera's timeline: reading the G-code, drawing the layers and
// keeping the pictures only while a print runs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { MockDriver } = require('../drivers/mock');
const { FILES } = require('../drivers/sample-gcode');
const { LayerPreviews, readPlan, drawFrames, reader } = require('../lib/layer-preview');
const { MoonrakerDriver } = require('../drivers/moonraker');
const { OctoPrintDriver } = require('../drivers/octoprint');
const { startHub } = require('./start-hub');

const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'layer-preview-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
const until = async (check, what) => {
  for (let i = 0; i < 200; i++) {
    const value = await check();
    if (value) return value;
    await sleep(50);
  }
  throw new Error(`Timed out: ${what}`);
};
// Square loops of 40 mm at 10 mm/s: 4 s a layer as far as the moves go.
function box(layers, { marks = true, extra = () => [], head = [], tail = [] } = {}) {
  const out = ['M83', ...head, ';TYPE:Custom', 'G1 X0 Y0 Z0.2 F600', 'G1 X5 E1'];
  for (let n = 1; n <= layers; n++) {
    if (marks) out.push(';LAYER_CHANGE');
    out.push(...extra(n), `G1 Z${(n * 0.2).toFixed(1)}`, ';TYPE:Outer wall', 'G0 X10 Y10');
    for (const [x, y] of [[20, 10], [20, 20], [10, 20], [10, 10]]) out.push(`G1 X${x} Y${y} E1`);
  }
  return [...out, ...tail];
}
const planOf = (lines) => readPlan(() => lines);

test('reads height, time and grams per layer', () => {
  const { plan } = planOf(box(4, { tail: ['; filament used [g] = 34', '; estimated printing time (normal mode) = 1m 40s'] }));
  assert.equal(plan.layers, 4);
  assert.deepEqual(plan.z, [0.2, 0.4, 0.6, 0.8]);
  assert.equal(plan.time.length, 5);
  assert.equal(plan.time[4], 100, 'spread over the slicer’s estimate');
  assert.ok(plan.time.every((t, i) => !i || t > plan.time[i - 1]));
  assert.deepEqual(plan.used, { 0: [2, 10, 18, 26, 34] });
  assert.equal(plan.roughGrams, false);
});

test('follows the times the slicer wrote', () => {
  // Layer 3 takes far longer than its moves suggest.
  const left = { 1: 10, 2: 9, 3: 8, 4: 2 };
  const m73 = planOf(box(4, { extra: (n) => [`M73 P${n} R${left[n]}`] })).plan;
  assert.deepEqual(m73.time.slice(1, 4), [60, 120, 480]);
  assert.equal(m73.time[4], 600);
  const cura = planOf(box(3, { marks: false, extra: (n) => [...(n > 1 ? [`;TIME_ELAPSED:${(n - 1) * 50}`] : []), `;LAYER:${n - 1}`], head: [';TIME:200'] })).plan;
  assert.deepEqual(cura.time.slice(1), [50, 100, 200]);
  assert.equal(cura.roughGrams, true, 'no weight in the file');
});

test('finds layers without comments, and splits the filament per tool', () => {
  assert.equal(planOf(box(5, { marks: false })).plan.layers, 5);
  const { plan } = planOf(box(2, { extra: (n) => [`T${n - 1}`], tail: ['; filament used [g] = 5, 8'] }));
  assert.deepEqual(plan.used, { 0: [1, 5, 5], 1: [0, 0, 8] });
  assert.equal(planOf(['G28', 'M104 S200']), null);
});

test('draws the part growing, with fewer pictures than layers for tall prints', () => {
  const lines = box(400);
  const sizes = [];
  drawFrames(() => lines, planOf(lines), (n, data) => {
    assert.equal(n, sizes.length);
    assert.equal(data.subarray(1, 4).toString(), 'PNG');
    sizes.push(data.length);
  });
  assert.equal(sizes.length, 300);
});

test('binary G-code can’t be read', (t) => {
  const dir = temp(t);
  fs.writeFileSync(path.join(dir, 'a.gcode'), 'GCDE....');
  assert.equal(reader(path.join(dir, 'a.gcode')), null);
});

const driver = (source = null) => ({
  cfg: { id: 'p' },
  state: { online: true, job: { layer: 0 } },
  gcodeSource: () => source,
});

test('makes the pictures when a print starts, notes when layers start, and deletes it all at the end', async (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'a.gcode');
  fs.writeFileSync(file, box(6).join('\n'));
  const previews = new LayerPreviews(dir, { libraryFile: () => ({ file, name: 'a.gcode' }) });
  const p = driver();
  const job = { id: 'job-1', file: 'a.gcode' };
  previews.observe(p, job);
  assert.equal(previews.view('p').status, 'making');
  const ready = await until(() => previews.view('p').status === 'ready' && previews.view('p'), 'pictures');
  assert.deepEqual([ready.frames, ready.done, ready.plan.layers], [6, 6, 6]);
  assert.ok(fs.existsSync(previews.framePath('p', 'job-1', '5')));
  for (const [id, frame] of [['job-1', '6'], ['job-1', '../plan.json'], ['other', '0']]) assert.equal(previews.framePath('p', id, frame), null);
  assert.equal(previews.view('p', 200).plan, null, 'another file with this name');
  assert.ok(previews.view('p', 7).plan, 'printers may count one more');

  for (const layer of [1, 1, 2, 4]) { p.state.job.layer = layer; previews.observe(p, job); }
  assert.deepEqual(previews.view('p').times.map(([layer]) => layer), [1, 2, 4]);

  // A restart of the hub keeps them; the layer it comes back to isn't a start.
  const again = new LayerPreviews(dir, { libraryFile: () => assert.fail('already made') });
  fs.mkdirSync(path.join(dir, 'layer-previews/old'));
  again.tidy(['job-1']);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'layer-previews')), ['job-1']);
  p.state.job.layer = 5;
  again.observe(p, job);
  assert.equal(again.view('p').status, 'ready');
  assert.deepEqual(again.view('p').times.map(([layer]) => layer).sort(), [1, 2, 4]);

  again.observe(p, undefined);
  assert.equal(again.view('p'), null);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'layer-previews')), []);
});

test('fetches the printer’s copy of a file the library doesn’t have', async (t) => {
  const dir = temp(t);
  let asked = 0;
  const server = http.createServer((req, res) => {
    asked++;
    if (asked === 1) { res.writeHead(503); return res.end(); }
    assert.equal(req.headers['x-api-key'], 'k');
    res.end(box(3).join('\n'));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const previews = new LayerPreviews(dir, { libraryFile: () => null, retryMs: 10 });
  const source = { url: `http://127.0.0.1:${server.address().port}/a`, headers: { 'X-Api-Key': 'k' } };
  previews.observe(driver(source), { id: 'j', file: 'a.gcode' });
  await until(() => previews.view('p').status === 'ready', 'download');
  assert.equal(asked, 2, 'tried again');
  assert.equal(fs.existsSync(path.join(dir, 'layer-previews/j/source')), false);

  previews.observe(driver(null), { id: 'k', file: 'b.gcode' });
  await until(() => previews.view('p').status === 'none', 'no file');
});

test('stopping a print while its pictures are being made leaves nothing behind', async (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'a.gcode');
  fs.writeFileSync(file, box(3000).join('\n'));
  const previews = new LayerPreviews(dir, { libraryFile: () => ({ file, name: 'a.gcode' }) });
  previews.observe(driver(), { id: 'j', file: 'a.gcode' });
  await until(() => previews.view('p').done > 2, 'first pictures');
  previews.observe(driver(), undefined);
  await previews.queue;
  assert.deepEqual(fs.readdirSync(path.join(dir, 'layer-previews')), []);
});

test('Klipper and OctoPrint hand out the file being printed', () => {
  const klipper = new MoonrakerDriver({ id: 'k', type: 'moonraker', host: '10.0.0.2', apiKey: 'x' }, {});
  assert.match(klipper.gcodeSource('sub dir/a#1.gcode').url, /\/server\/files\/gcodes\/sub%20dir\/a%231\.gcode$/);
  const octo = new OctoPrintDriver({ id: 'o', type: 'octoprint', host: '10.0.0.3', apiKey: 'x' }, {});
  const source = octo.gcodeSource('a.gcode');
  assert.match(source.url, /\/downloads\/files\/local\/a\.gcode$/);
  assert.equal(source.headers['X-Api-Key'], 'x');
});

test('the simulator prints the part its file is named after, and its layer matches its progress', async () => {
  const sim = new MockDriver({ id: 'sim' }, {});
  const sources = FILES.map((file) => sim.gcodeSource(file).data);
  assert.equal(new Set(sources).size, FILES.length, 'each file is another part');
  for (const [i, file] of FILES.entries()) {
    const { plan } = planOf(sources[i].split('\n'));
    await sim.startPrint(file);
    Object.assign(sim.sim, { status: 'paused', progress: 50 });
    sim.tick();
    const { layer, totalLayers } = sim.state.job, half = plan.time[plan.layers] / 2;
    assert.equal(totalLayers, plan.layers);
    assert.ok(plan.time[layer - 1] <= half && plan.time[layer] >= half, file);
  }
});

test('the hub serves the layers of a running print and forgets them when it’s cancelled', async (t) => {
  const hub = await startHub({ printers: [{ id: 'sim', name: 'Sim', type: 'mock', startPrinting: true }] });
  t.after(() => hub.stop());
  const cookie = hub.admin;
  const layers = () => hub.call('/api/printers/sim/layers', { cookie });
  const { data } = await until(async () => {
    const res = await layers();
    return res.data.status === 'ready' && res;
  }, 'layers');
  assert.equal(data.plan.layers, 240);
  assert.equal(data.frames, 240);
  assert.equal(data.grams, 20);
  const frame = await fetch(`${hub.base}/api/printers/sim/layers/10?job=${data.job}`, { headers: { Cookie: cookie } });
  assert.equal(frame.headers.get('content-type'), 'image/png');
  assert.equal((await hub.call('/api/printers/sim/layers')).status, 401);
  await hub.call('/api/printers/sim/cancel', { cookie, body: {} });
  await until(async () => (await layers()).data.job === null, 'end');
  assert.deepEqual(fs.readdirSync(path.join(hub.dir, 'data', 'layer-previews')), []);
});

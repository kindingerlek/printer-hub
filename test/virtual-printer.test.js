// The simulator's virtual printer (lib/virtual-printer.js) and its timelapse frames.
const test = require('node:test');
const assert = require('node:assert');
const { camera, part, partFor, pose, parked, printer, stl } = require('../lib/virtual-printer');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { MockDriver } = require('../drivers/mock');
const { FILES, sampleGcode } = require('../drivers/sample-gcode');
const { bake, readPlan } = require('../lib/layer-preview');
const shapes = require('../scripts/demo-seed/shapes');
const { startHub } = require('./start-hub');

const NAMES = ['boat', 'cube', 'stand', 'clips', 'vase'];

test('the file name picks the part', () => {
  assert.deepEqual(
    ['benchy.gcode', 'calibration_cube.gcode', 'phone_stand.3mf', 'cable_clip_x8.gcode', 'other.gcode', null].map(partFor),
    [...NAMES, 'vase']
  );
});

test('a cut leaves nothing above it, and its top fills the outline there', () => {
  for (const name of NAMES) {
    const model = part(name), { position, normal } = model.mesh;
    assert.ok(position.every(Number.isFinite) && normal.every(Number.isFinite), name);
    assert.equal(model.below(model.height), model.mesh);
    assert.equal(model.cap(model.height).count, 0);
    for (const share of [0.1, 0.5, 0.9]) {
      const h = model.height * share, below = model.below(h).position, cap = model.cap(h).position;
      assert.ok(below.length && cap.length, name);
      for (let i = 1; i < below.length; i += 3) assert.ok(below[i] <= h + 1e-6, `${name} at ${h}`);
      for (let i = 1; i < cap.length; i += 3) assert.equal(cap[i], h);
    }
  }
});

test('the head follows the outline at the cut, over the plate', () => {
  for (const name of NAMES) {
    const model = part(name);
    for (const share of [0.01, 0.5, 1]) {
      const path = model.path(model.height * share);
      assert.ok(path.length > 10);
      for (let i = 0; i <= 50; i++) for (const v of path.at(i / 50)) assert.ok(Math.abs(v) < 100, `${name} ${share}: ${v}`);
    }
  }
});

test('reads STL files, centered and standing on the plate', () => {
  const model = stl(shapes.stl('box'));
  assert.equal(Math.round(model.height), 28);
  assert.equal(model.outlines(10).length, 1);
  assert.ok(model.outlines(10)[0].every(([x, z]) => Math.abs(Math.max(Math.abs(x), Math.abs(z)) - 20) < 1));
  assert.equal(stl(Buffer.from('not a model')), null);
});

test('the nozzle meets the part the same way on both printers', () => {
  const spot = { x: 12, z: -7, h: 30 };
  for (const kind of ['open', 'enclosed']) {
    const { bed, head } = pose(kind, spot);
    assert.deepEqual(head.map((v, i) => v - bed[i]), [12, 30, -7]);
    assert.ok(parked(kind, 30, false).h > 30);
    assert.ok(printer(kind).head.count > 0);
  }
});

test('the open printer’s camera goes up with the beam, the enclosed one’s stays', () => {
  for (const [kind, up] of [['open', 40], ['enclosed', 0]]) {
    const low = camera(kind, 10), high = camera(kind, 50);
    for (const key of ['from', 'at']) assert.deepEqual(high[key].map((v, i) => v - low[key][i]), [0, up, 0]);
  }
});

test('the simulator says what its camera shows, and draws it for timelapses', async () => {
  const enclosed = new MockDriver({ id: 'a', startPrinting: true }, {});
  const open = new MockDriver({ id: 'b', multiColor: true }, {});
  enclosed.tick();
  open.tick();
  assert.equal(enclosed.state.camera, 'virtual');
  const { cut, ...scene } = enclosed.state.scene;
  assert.deepEqual(scene, { kind: 'enclosed', part: 'boat', model: null, color: [224, 136, 58] });
  assert.ok(cut > 0 && cut < 0.5);
  assert.equal(open.state.scene.part, null, 'an empty plate');
  await open.startPrint('calibration_cube.gcode', { mapping: { 0: 1 } });
  assert.deepEqual(open.state.scene, { kind: 'open', part: 'cube', model: null, cut: 0, color: [239, 96, 163] });
  const before = enclosed.captureFrame(), again = enclosed.captureFrame();
  assert.equal(before.type, 'image/png');
  assert.deepEqual([before.data.readUInt32BE(16), before.data.readUInt32BE(20)], [640, 360]);
  assert.ok(before.data.equals(again.data), 'the head is parked, so nothing moves between frames');
  enclosed.sim.progress = 80;
  assert.ok(!enclosed.captureFrame().data.equals(before.data), 'the part grew');
  await enclosed.setLight(false);
  assert.ok(open.captureFrame().data.length > 1000);
});

test('the model is cut at the height the G-code gives the layer being printed', async () => {
  for (const file of FILES) {
    const lines = sampleGcode(file).split('\n'), { plan } = readPlan(() => lines), sim = new MockDriver({ id: 'a' }, {});
    assert.ok(Math.abs(plan.z.at(-1) - part(partFor(file)).height) < 0.01, `${file} is sliced from the model shown`);
    await sim.startPrint(file);
    for (const progress of [0, 1, 40, 100]) {
      Object.assign(sim.sim, { status: 'paused', progress });
      sim.tick();
      const { job: { layer }, scene } = sim.state;
      assert.equal(scene.cut, layer ? plan.z[layer - 1] / plan.z.at(-1) : 0);
    }
  }
});

test('uses the model a file was sliced from only if it is as high as the G-code', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'camera-model-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'a.stl'), sim = new MockDriver({ id: 'a' }, {});
  await sim.upload('gear_1.gcode', shapes.gcode({ shape: 'gear', grams: 5, min: 30 }).data);
  await sim.startPrint('gear_1.gcode');
  for (const [shape, key] of [['gear', 'k'], ['vase', null]]) {
    fs.writeFileSync(file, shapes.stl(shape));
    sim.useModel({ key: 'k', item: 'i', file });
    sim.tick();
    assert.equal(sim.state.scene.model, key, shape);
  }
});

test('bakes G-code into a light solid with the same outlines and height', () => {
  for (const file of FILES) {
    const lines = sampleGcode(file).split('\n'), whole = part(partFor(file)), rough = stl(bake(() => lines, true));
    assert.ok(Math.abs(rough.height - whole.height) < 0.6, `${file}: ${rough.height}`);
    assert.ok(rough.mesh.count / 3 < 20000);
    const area = (model) => { const cap = model.cap(whole.height * 0.52).position; let sum = 0; for (let i = 0; i < cap.length; i += 18) sum += Math.abs(cap[i + 3] - cap[i]); return sum; };
    assert.ok(Math.abs(area(rough) / area(whole) - 1) < 0.1, `${file}: as wide, with the same hollows`);
  }
  // Without the names of the walls, the outside is enough.
  const plain = sampleGcode('calibration_cube.gcode').split('\n').filter((line) => !line.startsWith(';TYPE:'));
  assert.ok(Math.abs(stl(bake(() => plain, true)).height - 52) < 0.6);
  assert.equal(bake(() => ['G28'], true), null);
});

test('a file without a model shows the baked one, never a ready-made part', async (t) => {
  const hub = await startHub({ printers: [{ id: 'sim', name: 'Sim', type: 'mock', multiColor: true, speed: 1 }] });
  t.after(() => hub.stop());
  const cookie = hub.admin;
  const { data } = shapes.gcode({ shape: 'gear', grams: 5, min: 30, printer: 'kobrax' });
  await fetch(`${hub.base}/api/printers/sim/upload?name=benchy_custom.gcode`, { method: 'POST', headers: { Origin: hub.base, Cookie: cookie }, body: data });
  await hub.call('/api/spools', { cookie, body: { printerId: 'sim', slot: 0, material: 'PLA' } });
  const options = (await hub.call('/api/printers/sim/print-options?file=benchy_custom.gcode', { cookie })).data;
  const mapping = Object.fromEntries(options.colors.map((c) => [c.index, 0])), roll = options.slots.find((slot) => slot.index === 0).roll.id;
  const start = await hub.call('/api/printers/sim/print', { cookie, body: { file: 'benchy_custom.gcode', mapping, confirmedRolls: Object.fromEntries(options.colors.map((c) => [c.index, roll])) } });
  assert.equal(start.status, 200, start.data.error);
  let scene;
  for (let i = 0; i < 80 && !scene?.model; i++) {
    await sleep(100);
    scene = (await hub.call('/api/printers', { cookie })).data[0].scene;
    assert.equal(scene.part, null);
  }
  assert.match(scene.model, /^baked-/);
  const got = await fetch(`${hub.base}/api/printers/sim/model?key=${scene.model}`, { headers: { Cookie: cookie } });
  assert.equal(got.status, 200);
  assert.ok(Math.abs(stl(new Uint8Array(await got.arrayBuffer())).height - 12) < 0.4);
});

test('the hub finds the model of a print, and gives it only for that print', async (t) => {
  const hub = await startHub({ printers: [{ id: 'sim', name: 'Sim', type: 'mock', multiColor: true, speed: 1 }] });
  t.after(() => hub.stop());
  const cookie = hub.admin;
  const send = async (url, body) => {
    const res = await fetch(hub.base + url, { method: 'POST', headers: { Origin: hub.base, Cookie: cookie }, body });
    assert.equal(res.status, 200, await res.text());
  };
  const model = shapes.stl('gear');
  await send('/api/library?name=gear.stl', model);
  await send('/api/printers/sim/upload?name=Gear_KobraX.gcode', shapes.gcode({ shape: 'gear', grams: 5, min: 30, printer: 'kobrax' }).data);
  await hub.call('/api/spools', { cookie, body: { printerId: 'sim', slot: 0, material: 'PLA' } });
  const options = (await hub.call('/api/printers/sim/print-options?file=Gear_KobraX.gcode', { cookie })).data;
  const roll = options.slots.find((slot) => slot.index === 0).roll.id;
  const start = await hub.call('/api/printers/sim/print', { cookie, body: { file: 'Gear_KobraX.gcode', mapping: { 0: 0 }, confirmedRolls: { 0: roll } } });
  assert.equal(start.status, 200, start.data.error);
  let key = null;
  for (let i = 0; i < 50 && !key; i++) {
    await sleep(100);
    key = (await hub.call('/api/printers', { cookie })).data[0].scene.model;
  }
  assert.ok(key, 'the camera shows the model');
  const url = `${hub.base}/api/printers/sim/model?key=`;
  const got = await fetch(url + key, { headers: { Cookie: cookie } });
  assert.ok(Buffer.from(await got.arrayBuffer()).equals(model));
  assert.equal((await fetch(url + key)).status, 401);
  assert.equal((await fetch(`${url}other`, { headers: { Cookie: cookie } })).status, 404);
  await hub.call('/api/printers/sim/cancel', { cookie, body: {} });
  assert.equal((await fetch(url + key, { headers: { Cookie: cookie } })).status, 404);
});

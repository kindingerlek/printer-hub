// The simulator's virtual printer (lib/virtual-printer.js) and its timelapse frames.
const test = require('node:test');
const assert = require('node:assert');
const { part, partFor, pose, parked, printer } = require('../lib/virtual-printer');
const { MockDriver } = require('../drivers/mock');

const NAMES = ['boat', 'cube', 'stand', 'clips', 'vase'];

test('the file name picks the part', () => {
  assert.deepEqual(
    ['benchy.gcode', 'calibration_cube.gcode', 'phone_stand.3mf', 'cable_clip_x8.gcode', 'other.gcode', null].map(partFor),
    [...NAMES, 'vase']
  );
});

test('cutting a part at a layer leaves nothing above it', () => {
  for (const name of NAMES) {
    const model = part(name), { position, normal } = model.mesh;
    assert.equal(model.ends.length, model.layers + 1);
    assert.equal(model.ends.at(-1), model.mesh.count);
    assert.ok(position.every(Number.isFinite) && normal.every(Number.isFinite), name);
    for (let layer = 1; layer <= model.layers; layer++) {
      assert.ok(model.ends[layer] > model.ends[layer - 1], `${name}: layer ${layer} adds something`);
      for (let i = model.ends[layer - 1]; i < model.ends[layer]; i++) assert.ok(position[i * 3 + 1] <= model.y(layer) + 1e-6);
    }
  }
});

test('the head follows the outline of the layer, over the plate', () => {
  for (const name of NAMES) {
    const model = part(name);
    for (const layer of [1, Math.round(model.layers / 2), model.layers]) {
      const path = model.path(layer);
      assert.ok(path.length > 10);
      for (let i = 0; i <= 50; i++) for (const v of path.at(i / 50)) assert.ok(Math.abs(v) < 100, `${name} ${layer}: ${v}`);
    }
  }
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

test('the simulator says what its camera shows, and draws it for timelapses', async () => {
  const enclosed = new MockDriver({ id: 'a', startPrinting: true }, {});
  const open = new MockDriver({ id: 'b', multiColor: true }, {});
  enclosed.tick();
  open.tick();
  assert.equal(enclosed.state.camera, 'virtual');
  assert.deepEqual(enclosed.state.scene, { kind: 'enclosed', part: 'boat', color: [224, 136, 58] });
  assert.equal(open.state.scene.part, null, 'an empty plate');
  await open.startPrint('calibration_cube.gcode', { mapping: { 0: 1 } });
  assert.deepEqual(open.state.scene, { kind: 'open', part: 'cube', color: [239, 96, 163] });
  const before = enclosed.captureFrame(), again = enclosed.captureFrame();
  assert.equal(before.type, 'image/png');
  assert.deepEqual([before.data.readUInt32BE(16), before.data.readUInt32BE(20)], [640, 360]);
  assert.ok(before.data.equals(again.data), 'the head is parked, so nothing moves between frames');
  enclosed.sim.progress = 80;
  assert.ok(!enclosed.captureFrame().data.equals(before.data), 'the part grew');
  await enclosed.setLight(false);
  assert.ok(open.captureFrame().data.length > 1000);
});

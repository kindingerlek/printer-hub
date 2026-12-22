const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { layerUsage, usageAtLayer, readUsage, stoppedUsage } = require('../lib/gcode-usage');
const { JobLog, planFilamentUse } = require('../lib/jobs');

const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gcode-usage-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
};
// Purge 10 mm, then layers of 30, 20 and 10 mm; the second tool only prints layer 3.
const relative = ['M83', 'G1 X9 E10', ';LAYER_CHANGE', 'G1 X1 E30 ; E99', 'G1 E-2', 'G0 X5', 'G1 E2', ';LAYER_CHANGE', 'G1 X2 E20', ';LAYER_CHANGE', 'T1', 'G1 X3 E10', 'T1000', 'G1 X4 E.5'];

test('adds up extrusion per layer and tool, ignoring retractions and comments', async () => {
  assert.deepEqual(await layerUsage(relative), [[10], [40], [60], [60, 10.5]]);
});

test('absolute extrusion with resets gives the same result', async () => {
  const lines = ['M82', 'G92 E0', 'G1 E10', ';LAYER:0', 'G92 E0', 'G1 X1 E30', 'G1 E28', 'G1 E30', ';LAYER:1', 'G1 X2 E50'];
  assert.deepEqual(await layerUsage(lines), [[10], [40], [60]]);
});

test('a stopped print counts the whole layer it was on, per color, rounded up', async (t) => {
  const file = path.join(temp(t), 'a.gcode');
  fs.writeFileSync(file, relative.join('\r\n'));
  const usage = await readUsage(file, 2, 3);
  assert.deepEqual(usage, { used: [60], total: [60, 10.5] });
  const plan = [{ slot: 3, grams: 6, tool: 0 }, { slot: 1, grams: 2, tool: 1 }];
  assert.deepEqual(stoppedUsage(plan, usage), [{ slot: 3, grams: 6 }, { slot: 1, grams: 0 }]);
  assert.deepEqual(stoppedUsage([{ slot: 3, grams: 6.1, tool: 0 }, { slot: 1, grams: 2, tool: 1 }], await readUsage(file, 1, 3)), [
    { slot: 3, grams: 5 }, // 4.07
    { slot: 1, grams: 0 },
  ]);
});

test('a file that is not the one printed, or can’t be read, gives nothing', async (t) => {
  const dir = temp(t);
  const file = path.join(dir, 'a.gcode');
  fs.writeFileSync(file, relative.join('\n'));
  assert.equal(await usageAtLayer(file, 2, 200), null);
  assert.equal(await usageAtLayer(file, 90, 0), null);
  fs.writeFileSync(file, 'M83\nG1 X1 E5\n');
  assert.equal(await usageAtLayer(file, 1, 0), null);
  assert.equal(await usageAtLayer(path.join(dir, 'b.bgcode'), 1, 0), null);
});

test('the job log keeps the last layer and step, and uses the measured weight', (t) => {
  const log = new JobLog(temp(t));
  const see = (status, job) => log.observe({ id: 'p', name: 'P', online: true, status, job: job && { file: 'a.gcode', totalLayers: 240, ...job } });
  see('printing', { progress: 30, layer: 57 });
  const [job] = log.list();
  log.setFilamentPlan(job.id, planFilamentUse([{ index: 0, slot: 2, grams: 100 }], null, true));
  see('cancelling', { progress: 30, layer: 0 });
  see('idle');
  assert.deepEqual([job.outcome, job.layer, job.totalLayers, job.step, job.grams], ['cancelled', 57, 240, 'printing', 30]);
  assert.match(job.endReason, /layer 57 of 240/);
  log.setStopUsage(job.id, [{ slot: 2, grams: 45 }]);
  assert.deepEqual(job.filament, [{ slot: 2, grams: 45 }]);
  job.stopUsage = undefined;
  job.progress = 30.1;
  log.edit(job.id, { outcome: 'failed' });
  assert.equal(job.grams, 31, 'estimates from progress round up too');
  log.edit(job.id, { outcome: 'completed' });
  assert.equal(job.grams, 100, 'a print marked completed used all of it');
  log.edit(job.id, { outcome: 'failed' });
  see('printing', { progress: 31, layer: 59 });
  assert.equal(job.outcome, 'printing');
  assert.equal(job.stopUsage, undefined, 'measured again if it carried on');
});

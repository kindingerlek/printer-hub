// How much filament a G-code file extrudes up to each layer, per tool (color).
const fs = require('node:fs');
const readline = require('node:readline');
const { Readable } = require('node:stream');
const { Worker, isMainThread, parentPort, workerData } = require('node:worker_threads');

const { ceilGrams } = require('./jobs');

const LAYER = /^;\s*(?:LAYER_CHANGE|CHANGE_LAYER|LAYER:\s*-?\d+)\s*$/i;

// `layers[n]` is what each tool has used by the end of layer n; 0 is the start
// G-code. Retractions cancel out against the moves that undo them.
async function layerUsage(lines) {
  const used = [];
  const layers = [];
  let tool = 0, e = 0, absolute = true;
  for await (const line of lines) {
    const first = line.charCodeAt(0);
    if (first === 59) { // ';'
      if (LAYER.test(line)) layers.push([...used]);
      continue;
    }
    if (first === 84) { // 'T'
      const t = /^T(\d+)/.exec(line);
      if (t && Number(t[1]) < 16) tool = Number(t[1]); // higher ones are firmware commands
      continue;
    }
    if (first === 77) { // 'M'
      if (/^M82\b/.test(line)) absolute = true;
      else if (/^M83\b/.test(line)) absolute = false;
      continue;
    }
    if (first !== 71) continue; // 'G'
    const move = /^G([0123]|92)\s([^;]*)/.exec(line);
    const value = move && /E(-?\d*\.?\d+)/.exec(move[2]);
    if (!value) continue;
    const v = Number(value[1]);
    if (move[1] === '92') { e = v; continue; }
    used[tool] = (used[tool] || 0) + (absolute ? v - e : v);
    if (absolute) e = v;
  }
  layers.push([...used]);
  return layers;
}

function open(file) {
  if (/\.bgcode$/i.test(file)) return null; // compressed binary
  if (!/\.3mf$/i.test(file)) return fs.createReadStream(file, 'latin1');
  const { readZip } = require('../slicer/imports');
  const plates = [...readZip(file, 512 * 1024 * 1024)].filter(([name]) => /^Metadata\/plate_\d+\.gcode$/.test(name));
  return plates.length === 1 ? Readable.from([plates[0][1].toString('latin1')]) : null;
}

// What a print that stopped during `layer` had used, as mm per tool. Counts all of
// that layer: better to show too little filament left on a spool than too much.
async function usageAtLayer(file, layer, totalLayers) {
  const input = open(file);
  if (!input) return null;
  const layers = await layerUsage(readline.createInterface({ input, crlfDelay: Infinity }));
  const count = layers.length - 1;
  // No layer marks, or a different file from the one the printer had.
  if (!count || layer > count + 1 || (totalLayers && Math.abs(totalLayers - count) > 1)) return null;
  return { used: layers[Math.max(1, Math.min(layer, count))], total: layers[count] };
}

// In a worker, as a big file would otherwise hold up the whole hub.
function readUsage(file, layer, totalLayers) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(__filename, { workerData: { file, layer, totalLayers } });
    worker.once('message', resolve);
    worker.once('error', reject);
    worker.once('exit', () => resolve(null));
  });
}

// The plan's grams, scaled by how much of its color the file had extruded, rounded up.
function stoppedUsage(plan, usage) {
  const sum = (list) => list.reduce((n, mm) => n + (mm || 0), 0);
  const single = usage.total.filter((mm) => mm > 0).length <= 1;
  return plan.map(({ slot, grams, tool }) => {
    const own = !single && usage.total[tool] > 0;
    const share = own ? (usage.used[tool] || 0) / usage.total[tool] : sum(usage.used) / sum(usage.total);
    return { slot, grams: ceilGrams(grams * Math.max(0, Math.min(1, share || 0))) };
  });
}

if (!isMainThread && workerData?.file && require.main === module)
  usageAtLayer(workerData.file, workerData.layer, workerData.totalLayers).then((result) => parentPort.postMessage(result));

module.exports = { layerUsage, usageAtLayer, readUsage, stoppedUsage };

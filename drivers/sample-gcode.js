// The simulator's own files: G-code sliced from the model its camera shows
// (lib/virtual-printer.js), so the layer pictures and the camera show one part.
const { part, partFor, spans } = require('../lib/virtual-printer');

const FILES = ['benchy.gcode', 'calibration_cube.gcode', 'phone_stand.3mf', 'cable_clip_x8.gcode'];
const LAYERS = 240;
const CENTER = 110;
const LINE = 0.8; // between lines of filling

function sampleGcode(file) {
  const { height, outlines } = part(partFor(file));
  const out = [
    '; estimated printing time (normal mode) = 1h 30m 0s', '; filament used [g] = 20', '; filament_colour = #E0883A', 'M83', 'G90',
    ';TYPE:Custom', 'G1 X10 Y5 Z0.2 F3000', 'G1 X90 E8',
  ];
  const at = ([x, z]) => `X${(CENTER + x).toFixed(3)} Y${(CENTER - z).toFixed(3)}`;
  const line = (a, b) => out.push(`G1 ${at(b)} E${(Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.033).toFixed(4)} F2400`);
  for (let layer = 1; layer <= LAYERS; layer++) {
    const z = (layer / LAYERS) * height, loops = outlines(z);
    out.push(';LAYER_CHANGE', `;Z:${z.toFixed(3)}`, `G1 Z${z.toFixed(3)} F600`, ';TYPE:Outer wall');
    for (const loop of loops) {
      out.push(`G1 ${at(loop[0])} F9000`);
      loop.forEach((point, i) => line(point, loop[(i + 1) % loop.length]));
    }
    out.push(';TYPE:Solid infill');
    const axis = layer % 2; // 0 fills along x, 1 along z
    const ends = loops.flat().map((point) => point[1 - axis]);
    for (let v = Math.min(...ends) + LINE / 2; v < Math.max(...ends); v += LINE) {
      for (const ends of spans(loops, v, axis)) {
        const [a, b] = ends.map((u) => (axis ? [v, u] : [u, v]));
        out.push(`G1 ${at(a)} F9000`);
        line(a, b);
      }
    }
  }
  return out.join('\n');
}

module.exports = { FILES, sampleGcode };

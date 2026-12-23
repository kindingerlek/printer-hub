// The simulator's own files: G-code of the part each name promises, so the print
// timeline and the layer pictures show what is being printed.
// Millimeters. A shape gives the outlines at a height; one inside another is a hole.

const LAYERS = 240;
const CENTER = 110;
const LINE = 0.8; // between lines of filling
const TAU = Math.PI * 2;

const ring = (n, at) => Array.from({ length: n }, (_, i) => at((i / n) * TAU));
const circle = (x, y, r, n = 24) => ring(n, (a) => [x + r * Math.cos(a), y + r * Math.sin(a)]);
const box = (x, y, w, d) => [[x - w / 2, y - d / 2], [x + w / 2, y - d / 2], [x + w / 2, y + d / 2], [x - w / 2, y + d / 2]];

// Pointed at the bow (+x), flat at the stern, and wider higher up.
function hull(z, inset = 0) {
  const grow = 0.8 + 0.2 * Math.min(1, z / 14), side = 15 * grow - inset;
  const bow = Array.from({ length: 13 }, (_, i) => {
    const t = i / 6 - 1; // -1 to 1 around the bow
    return [(34 * grow - inset * 1.6) * (1 - Math.abs(t) ** 1.7), t * side];
  });
  return [[-26 * grow + inset, -side], ...bow, [-26 * grow + inset, side]];
}

function boat(z) {
  if (z <= 9) return [hull(z)];
  const out = z <= 16 ? [hull(z), hull(z, 2)] : [];
  if (z <= 23) out.push(box(-8, 0, 21, 19), box(-8, 0, 17, 15)); // cabin
  else if (z <= 33) for (const x of [-17, 1]) for (const y of [-8, 8]) out.push(box(x, y, 3, 3));
  else if (z <= 36) out.push(box(-8, 0, 25, 23)); // roof
  else out.push(circle(-11, 0, 4.5), circle(-11, 0, 2.5)); // chimney
  return out;
}

const cube = (z) => (z <= 5 ? [box(0, 0, 40, 40)] : [box(0, 0, 40, 40), circle(0, 0, 11, 32)]);

// A plate with a lip at the front, and a back that leans away.
function stand(z) {
  if (z <= 5) return [box(0, 0, 60, 66)];
  const out = [box(0, 8 + z * 0.3, 60, 8)];
  if (z <= 16) out.push(box(0, -29, 60, 6));
  return out;
}

// Eight open rings, in two rows.
const clips = () => Array.from({ length: 8 }, (_, i) => {
  const x = (i % 4) * 24 - 36, y = i < 4 ? -13 : 13;
  const arc = (r) => Array.from({ length: 19 }, (_, k) => {
    const a = -Math.PI / 2 + 0.6 + (k / 18) * (TAU - 1.2);
    return [x + r * Math.cos(a), y + r * Math.sin(a)];
  });
  return [...arc(9), ...arc(6).reverse()];
});

const PARTS = {
  'benchy.gcode': { height: 48, outlines: boat },
  'calibration_cube.gcode': { height: 40, outlines: cube },
  'phone_stand.3mf': { height: 72, outlines: stand },
  'cable_clip_x8.gcode': { height: 12, outlines: clips },
};

// Where a line across at `v` is inside the outlines, as pairs of ends.
function across(outlines, v, axis) {
  const cuts = [];
  for (const loop of outlines) loop.forEach((a, i) => {
    const b = loop[(i + 1) % loop.length], other = 1 - axis;
    if ((a[other] > v) !== (b[other] > v)) cuts.push(a[axis] + ((v - a[other]) / (b[other] - a[other])) * (b[axis] - a[axis]));
  });
  cuts.sort((a, b) => a - b);
  return cuts;
}

function sampleGcode(file) {
  const { height, outlines } = PARTS[file];
  const out = [
    '; estimated printing time (normal mode) = 1h 30m 0s', '; filament used [g] = 20', '; filament_colour = #E0883A', 'M83', 'G90',
    ';TYPE:Custom', 'G1 X10 Y5 Z0.2 F3000', 'G1 X90 E8',
  ];
  const at = ([x, y]) => `X${(CENTER + x).toFixed(3)} Y${(CENTER + y).toFixed(3)}`;
  const line = (a, b) => out.push(`G1 ${at(b)} E${(Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.033).toFixed(4)} F2400`);
  for (let layer = 1; layer <= LAYERS; layer++) {
    const z = (layer / LAYERS) * height, loops = outlines(z);
    out.push(';LAYER_CHANGE', `;Z:${z.toFixed(3)}`, `G1 Z${z.toFixed(3)} F600`, ';TYPE:Outer wall');
    for (const loop of loops) {
      out.push(`G1 ${at(loop[0])} F9000`);
      loop.forEach((point, i) => line(point, loop[(i + 1) % loop.length]));
    }
    out.push(';TYPE:Solid infill');
    const axis = layer % 2; // 0 fills along x, 1 along y
    const ends = loops.flat().map((point) => point[1 - axis]);
    for (let v = Math.min(...ends) + LINE / 2; v < Math.max(...ends); v += LINE) {
      const cuts = across(loops, v, axis);
      for (let i = 0; i + 1 < cuts.length; i += 2) {
        const [a, b] = [cuts[i], cuts[i + 1]].map((u) => (axis ? [v, u] : [u, v]));
        out.push(`G1 ${at(a)} F9000`);
        line(a, b);
      }
    }
  }
  return out.join('\n');
}

module.exports = { FILES: Object.keys(PARTS), sampleGcode };

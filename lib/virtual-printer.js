// The simulator's virtual printer: shapes, parts and motion, as plain numbers.
// The browser draws it with three.js (frontend/camera/virtual-camera.js) and the
// hub draws the timelapse frames (lib/virtual-frame.js), so both show one scene.
// Millimetres; x right, y up, z toward the front. The nozzle prints at x, z = 0
// give or take the part, and the plate's top is y = 0 of the bed group.

const STEP = 2; // between the outlines a ready-made part is built from
const TAU = Math.PI * 2;

const CAMERAS = {
  // On the right end of the beam, looking along it as on a Kobra X: it goes up with
  // the nozzle, the bed slides from side to side and the head comes and goes.
  // Heights are above the nozzle.
  open: { from: [178, 58, 24], at: [0, 17, 0], fov: 60 },
  // In the top front corner of the chamber, looking down at the plate.
  enclosed: { from: [-112, 62, 150], at: [8, -30, -8], fov: 54 },
};

const LIGHTS = {
  open: { sun: [170, 330, 150], sunPower: 2.1, sky: [1, 0.97, 0.93], ground: [0.42, 0.38, 0.36], skyPower: 1.75 },
  enclosed: { sun: [-70, 240, 120], sunPower: 2.2, sky: [0.93, 0.97, 1], ground: [0.3, 0.32, 0.36], skyPower: 1.5 },
  off: { sunPower: 0.16, sky: [0.5, 0.62, 0.9], ground: [0.12, 0.13, 0.2], skyPower: 0.42 },
};

// ---- Meshes: loose triangles with a normal and a linear color per corner ------------

const linear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
const rgb = (hex) => [16, 8, 0].map((shift) => linear(((hex >> shift) & 255) / 255));

class Mesh {
  constructor() { this.position = []; this.normal = []; this.color = []; }

  get count() { return this.position.length / 3; }

  // Corners are ordered to face the way their normals point.
  tri(a, b, c, na, nb, nc, color) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const facing = (uy * vz - uz * vy) * na[0] + (uz * vx - ux * vz) * na[1] + (ux * vy - uy * vx) * na[2];
    if (facing < 0) { [b, c] = [c, b]; [nb, nc] = [nc, nb]; }
    this.position.push(...a, ...b, ...c);
    this.normal.push(...na, ...nb, ...nc);
    this.color.push(...color, ...color, ...color);
  }

  quad(a, b, c, d, na, nb, nc, nd, color) {
    this.tri(a, b, c, na, nb, nc, color);
    this.tri(a, c, d, na, nc, nd, color);
  }
}

// ---- Outlines: loops of [x, z] points, going round from +x to +z --------------------

const circle = (x, z, r, n = 40) =>
  Array.from({ length: n }, (_, i) => [x + r * Math.cos((i / n) * TAU), z + r * Math.sin((i / n) * TAU)]);

function rounded(x, z, w, d, r, steps = 4) {
  const out = [];
  r = Math.min(r, w / 2, d / 2);
  for (let corner = 0; corner < 4; corner++) {
    const cx = x + (corner === 0 || corner === 3 ? 1 : -1) * (w / 2 - r);
    const cz = z + (corner < 2 ? 1 : -1) * (d / 2 - r);
    for (let i = 0; i <= steps; i++) {
      const a = ((corner + i / steps) * Math.PI) / 2;
      out.push([cx + r * Math.cos(a), cz + r * Math.sin(a)]);
    }
  }
  return out;
}

// Outward [x, z] normals for both ends of every side; shallow bends are smoothed.
function sideNormals(loop, sign) {
  const n = loop.length;
  const sides = loop.map((p, i) => {
    const q = loop[(i + 1) % n], dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz) || 1;
    return [(sign * dz) / l, (-sign * dx) / l];
  });
  const blend = (a, b) => {
    if (a[0] * b[0] + a[1] * b[1] < 0.8) return a;
    const x = a[0] + b[0], z = a[1] + b[1], l = Math.hypot(x, z) || 1;
    return [x / l, z / l];
  };
  return sides.map((s, i) => [blend(s, sides[(i + n - 1) % n]), blend(s, sides[(i + 1) % n])]);
}

// The wall between a loop at y0 and the same loop, maybe changed, at y1.
function wall(mesh, low, high, y0, y1, color, sign = 1) {
  const n = low.length, normals = sideNormals(high, sign);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, [s, t] = normals[i];
    const tilt = (k, [x, z]) => {
      const y = -((high[k][0] - low[k][0]) * x + (high[k][1] - low[k][1]) * z) / (y1 - y0);
      const l = Math.hypot(1, y);
      return [x / l, y / l, z / l];
    };
    const a = tilt(i, s), b = tilt(j, t);
    mesh.quad([low[i][0], y0, low[i][1]], [low[j][0], y0, low[j][1]], [high[j][0], y1, high[j][1]], [high[i][0], y1, high[i][1]],
      a, b, b, a, color);
  }
}

// Fills an outline by pairing its points from both ends, which works for convex
// shapes and for bands bent like a C. With a hole, fills the ring between them.
function fill(mesh, loop, hole, y, color, up = 1) {
  const n = loop.length, normal = [0, up, 0], at = ([x, z]) => [x, y, z];
  const quad = (a, b, c, d) => mesh.quad(at(a), at(b), at(c), at(d), normal, normal, normal, normal, color);
  if (hole) { for (let i = 0; i < n; i++) quad(loop[i], loop[(i + 1) % n], hole[(i + 1) % n], hole[i]); return; }
  for (let i = 0; i < n / 2 - 1; i++) quad(loop[i], loop[i + 1], loop[n - 2 - i], loop[n - 1 - i]);
}

// A box with rounded, bevelled edges, from its lowest y.
function box(mesh, [x, y, z], [w, h, d], hex, { r = 3, bevel = 1.2 } = {}) {
  const color = rgb(hex), inner = rounded(x, z, w - bevel * 2, d - bevel * 2, r - bevel / 2), outer = rounded(x, z, w, d, r);
  wall(mesh, inner, outer, y, y + bevel, color);
  wall(mesh, outer, outer, y + bevel, y + h - bevel, color);
  wall(mesh, outer, inner, y + h - bevel, y + h, color);
  fill(mesh, inner, null, y, color, -1);
  fill(mesh, inner, null, y + h, color);
}

function plane(mesh, corners, normal, hex) {
  mesh.quad(...corners, normal, normal, normal, normal, rgb(hex));
}

// A round bar along x, y or z ('x' | 'y' | 'z'), centred on its start.
function bar(mesh, start, axis, length, radius, hex, { end = radius, n = 20 } = {}) {
  const color = rgb(hex);
  const place = (u, v, w) => (axis === 'x' ? [w, u, v] : axis === 'y' ? [u, w, v] : [u, v, w]);
  const at = (p) => p.map((v, i) => v + start[i]);
  const front = place(0, 0, Math.sign(length)), back = front.map((v) => -v);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU, b = ((i + 1) / n) * TAU;
    const na = place(Math.cos(a), Math.sin(a), 0), nb = place(Math.cos(b), Math.sin(b), 0);
    const p = (angle, r, w) => at(place(r * Math.cos(angle), r * Math.sin(angle), w));
    mesh.quad(p(a, radius, 0), p(b, radius, 0), p(b, end, length), p(a, end, length), na, nb, nb, na, color);
    mesh.tri(at(place(0, 0, length)), p(a, end, length), p(b, end, length), front, front, front, color);
    mesh.tri(at(place(0, 0, 0)), p(a, radius, 0), p(b, radius, 0), back, back, back, color);
  }
}

// ---- Parts --------------------------------------------------------------------------
// Each is a list of solids: from and to in height, and the outline at a height
// (with a hole, if it has one, of as many points).

const hull = (h, inset = 0) => {
  const grow = 0.8 + 0.2 * Math.sqrt(Math.min(1, h / 26)), n = 44;
  return Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU, c = Math.cos(a), s = Math.sin(a);
    // Pointed at the bow (+x), square at the stern.
    const x = c > 0 ? c * (46 * grow - inset * 1.7) : -(Math.abs(c) ** 0.45) * (36 * grow - inset);
    const half = 20 * grow - inset;
    return [x, c > 0 ? Math.sign(s) * half * (1 - c ** 2.3) ** 0.8 : Math.sign(s) * half * Math.min(1, Math.abs(s) ** 0.35)];
  });
};
const steady = (loop) => () => loop;
const turned = (outline, angle) => {
  const c = Math.cos(angle), s = Math.sin(angle);
  return outline && ((h) => outline(h).map(([x, z]) => [x * c - z * s, x * s + z * c]));
};

function boat() {
  // The bow rises to a point: a band along the hull that draws in as it goes up.
  const bow = (h) => {
    const reach = 0.98 - ((h - 24) / 14) * 0.62, n = 11;
    const side = (inset) => Array.from({ length: n * 2 + 1 }, (_, i) => {
      const t = (i / n - 1) * reach, c = 1 - Math.abs(t) ** 1.6;
      const half = 20 - inset;
      return [c * (46 + (h - 24) * 0.25 - inset * 1.7), Math.sign(t) * half * Math.max(0, 1 - c ** 2.3) ** 0.8];
    });
    return [...side(0), ...side(2.6).reverse()];
  };
  const cabin = rounded(-11, 0, 30, 27, 3), room = rounded(-11, 0, 25, 22, 1.5);
  const post = (x, z) => ({ from: 34, to: 50, loop: steady(rounded(x, z, 4.5, 4.5, 1, 1)) });
  const solids = [
    { from: 0, to: 12, loop: (h) => hull(h) },
    { from: 12, to: 24, loop: (h) => hull(h), hole: (h) => hull(h, 3) },
    { from: 24, to: 38, loop: bow },
    { from: 12, to: 34, loop: steady(cabin), hole: steady(room) },
    post(1.7, 11.2), post(1.7, -11.2), post(-23.7, 11.2), post(-23.7, -11.2),
    { from: 50, to: 55, loop: (h) => rounded(-11, 0, 36 - (h - 50) * 0.8, 33 - (h - 50) * 0.8, 4) },
    { from: 55, to: 70, loop: steady(circle(-14, 0, 6, 24)), hole: steady(circle(-14, 0, 3.6, 24)) },
  ];
  // Turned so that both printers' cameras see its side.
  return solids.map((s) => ({ ...s, loop: turned(s.loop, 0.87), hole: turned(s.hole, 0.87) }));
}

function cube() {
  // Square outside, round hole inside, with matching points.
  const n = 48, half = 26;
  const square = Array.from({ length: n }, (_, i) => {
    const a = (i / n) * TAU, c = Math.cos(a), s = Math.sin(a), k = half / Math.max(Math.abs(c), Math.abs(s));
    return [c * k, s * k];
  });
  const scaled = (k) => square.map(([x, z]) => [x * k, z * k]);
  const edge = (h) => scaled(1 - Math.max(0, 2 - h, h - 50) * 0.03);
  return [
    { from: 0, to: 8, loop: edge },
    { from: 8, to: 52, loop: edge, hole: (h) => circle(0, 0, 13 + Math.max(0, h - 44) * 0.7, n) },
  ];
}

function stand() {
  return [
    { from: 0, to: 7, loop: steady(rounded(0, 0, 64, 70, 7)) },
    { from: 7, to: 20, loop: steady(rounded(0, 28, 64, 8, 3)) },
    { from: 7, to: 78, loop: (h) => rounded(0, 6 - (h - 7) * 0.48, 64 - Math.max(0, h - 66) * 1.1, 9, 4) },
    { from: 7, to: 40, loop: (h) => rounded(0, -31 + (h - 7) * 0.13, 12, Math.max(2, 9 + (h - 7) * -0.1), 1) },
  ];
}

function clips() {
  const out = [], n = 16;
  const clip = (x, z) => {
    const arc = (r) => Array.from({ length: n + 1 }, (_, i) => {
      const a = -Math.PI / 2 + 0.55 + (i / n) * (TAU - 1.1);
      return [x + r * Math.cos(a), z + r * Math.sin(a)];
    });
    return [...arc(12), ...arc(8).reverse()];
  };
  for (let i = 0; i < 8; i++) out.push({ from: 0, to: 18, loop: steady(clip((i % 4) * 32 - 48, i < 4 ? -19 : 19)) });
  return out;
}

function vase() {
  const at = (h, inset) => {
    const t = h / 92, n = 60;
    return Array.from({ length: n }, (_, i) => {
      const a = (i / n) * TAU, r = 25 + 9 * Math.sin(t * Math.PI * 1.5) + 2.8 * Math.cos(5 * (a + t * 1.6)) - inset;
      return [r * Math.cos(a), r * Math.sin(a)];
    });
  };
  return [
    { from: 0, to: 3, loop: (h) => at(h, 0) },
    { from: 3, to: 92, loop: (h) => at(h, 0), hole: (h) => at(h, 2.4) },
  ];
}

const PARTS = { boat, cube, stand, clips, vase };

// The ready-made part that suits a file's name.
function partFor(file) {
  const name = String(file || '').toLowerCase();
  if (/benchy|boat|ship|barco/.test(name)) return 'boat';
  if (/cube|cubo|calib|box|caixa/.test(name)) return 'cube';
  if (/stand|holder|dock|suporte|phone/.test(name)) return 'stand';
  if (/clip|hook|ring|presilha|gancho/.test(name)) return 'clips';
  return 'vase';
}

// ---- Solids: a 3D model that can be cut at any height --------------------------------

const ROW = 0.4; // between the rows that fill a cut
const SEAM = 0.05; // rows overlap a little, or pinholes show between them

// The stretches of a row that are inside the outlines, which may overlap.
function spans(loops, row, axis = 0) {
  const cuts = [];
  for (const loop of loops) loop.forEach((a, i) => {
    const b = loop[(i + 1) % loop.length], other = 1 - axis;
    if ((a[other] > row) === (b[other] > row)) return;
    cuts.push([a[axis] + ((row - a[other]) / (b[other] - a[other])) * (b[axis] - a[axis]), b[other] > a[other] ? 1 : -1]);
  });
  cuts.sort((a, b) => a[0] - b[0]);
  const out = [];
  let turns = 0, from = 0;
  for (const [at, turn] of cuts) {
    if (!turns) from = at;
    turns += turn;
    if (!turns && at > from) out.push([from, at]);
  }
  return out;
}

function solid(mesh) {
  const P = mesh.position;
  let height = 0;
  for (let i = 1; i < P.length; i += 3) height = Math.max(height, P[i]);

  // Outlines at a height, all going round the same way and holes the other way.
  const outlines = (h) => {
    const at = Math.min(height - 1e-3, Math.max(1e-3, h - 1e-3)) + 1.7e-4; // never exactly at a corner
    const next = new Map(), key = ([x, z]) => `${Math.round(x * 500)},${Math.round(z * 500)}`;
    for (let i = 0; i < P.length; i += 9) {
      const ends = [];
      for (let k = 0; k < 3; k++) {
        const a = i + k * 3, b = i + ((k + 1) % 3) * 3;
        if ((P[a + 1] > at) === (P[b + 1] > at)) continue;
        const t = (at - P[a + 1]) / (P[b + 1] - P[a + 1]), point = [P[a] + (P[b] - P[a]) * t, P[a + 2] + (P[b + 2] - P[a + 2]) * t];
        ends[P[b + 1] > P[a + 1] ? 0 : 1] = point; // the way round follows from which side goes up
      }
      if (!ends[0] || !ends[1] || key(ends[0]) === key(ends[1])) continue;
      const from = key(ends[0]);
      if (!next.has(from)) next.set(from, []);
      next.get(from).push(ends);
    }
    const loops = [];
    for (const list of next.values()) while (list.length) {
      const loop = [];
      for (let step = list.pop(); step; step = next.get(key(step[1]))?.pop()) loop.push(step[0]);
      if (loop.length > 2) loops.push(loop);
    }
    return loops;
  };

  return {
    mesh, height, outlines,
    // The flat top where the model is cut.
    cap(h) {
      const cut = new Mesh(), up = [0, 1, 0];
      if (h >= height) return cut;
      const loops = outlines(h), rows = loops.flat().map(([, z]) => z), last = rows.reduce((a, b) => Math.max(a, b), -Infinity);
      for (let z = rows.reduce((a, b) => Math.min(a, b), Infinity); z < last; z += ROW)
        for (const [a, b] of spans(loops, z + ROW / 2))
          cut.quad([a, h, z - SEAM], [b, h, z - SEAM], [b, h, z + ROW + SEAM], [a, h, z + ROW + SEAM], up, up, up, up, [0.94, 0.94, 0.94]);
      return cut;
    },
    // What is left of the model below a height. The browser lets the GPU do this.
    below(h) {
      if (h >= height) return mesh;
      const out = new Mesh();
      for (let i = 0; i < P.length; i += 9) {
        const corners = [0, 3, 6].map((k) => [P[i + k], P[i + k + 1], P[i + k + 2]]), n = [0, 1, 2].map((k) => mesh.normal[i + k]);
        const kept = corners.flatMap((a, k) => {
          const b = corners[(k + 1) % 3], points = a[1] <= h ? [a] : [];
          if (a[1] <= h !== b[1] <= h) { const t = (h - a[1]) / (b[1] - a[1]); points.push([a[0] + (b[0] - a[0]) * t, h, a[2] + (b[2] - a[2]) * t]); }
          return points;
        });
        for (let k = 2; k < kept.length; k++) out.tri(kept[0], kept[k - 1], kept[k], n, n, n, [1, 1, 1]);
      }
      return out;
    },
    // The way round the outlines at a height: { at(0..1) -> [x, z], length }.
    path(h) {
      const points = outlines(h).flatMap((loop) => [...loop, loop[0]]);
      if (!points.length) points.push([0, 0]);
      points.push(points[0]);
      const sums = [0];
      for (let i = 1; i < points.length; i++) sums.push(sums[i - 1] + Math.hypot(points[i][0] - points[i - 1][0], points[i][1] - points[i - 1][1]));
      const length = sums.at(-1);
      return {
        length,
        at(share) {
          const d = (share - Math.floor(share)) * length;
          let i = 1;
          while (i < sums.length - 1 && sums[i] < d) i++;
          const t = (d - sums[i - 1]) / (sums[i] - sums[i - 1] || 1), a = points[i - 1], b = points[i];
          return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        },
      };
    },
  };
}

const built = new Map();
function part(name) {
  if (!built.has(name)) {
    const mesh = new Mesh(), white = [1, 1, 1];
    for (const { from, to, loop, hole } of PARTS[name]()) {
      const steps = Math.ceil((to - from) / STEP);
      const at = (i) => from + ((to - from) * i) / steps;
      fill(mesh, loop(from), hole?.(from), from, white, -1);
      for (let i = 1; i <= steps; i++) {
        wall(mesh, loop(at(i - 1)), loop(at(i)), at(i - 1), at(i), white);
        if (hole) wall(mesh, hole(at(i - 1)), hole(at(i)), at(i - 1), at(i), white, -1);
      }
      fill(mesh, loop(to), hole?.(to), to, white);
    }
    built.set(name, solid(mesh));
  }
  return built.get(name);
}

// An STL file, standing in the middle of the plate. Null if it isn't one.
function stl(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), points = [];
  const count = bytes.byteLength >= 84 ? view.getUint32(80, true) : -1;
  if (bytes.byteLength === 84 + count * 50) {
    for (let i = 0; i < count; i++) for (let k = 0; k < 9; k++) points.push(view.getFloat32(96 + i * 50 + k * 4, true));
  } else {
    const text = new TextDecoder().decode(bytes);
    for (const m of text.matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)) points.push(Number(m[1]), Number(m[2]), Number(m[3]));
  }
  if (!points.length || points.length % 9 || !points.every(Number.isFinite)) return null;
  const low = [Infinity, Infinity, Infinity], high = [-Infinity, -Infinity, -Infinity];
  points.forEach((v, i) => { low[i % 3] = Math.min(low[i % 3], v); high[i % 3] = Math.max(high[i % 3], v); });
  const cx = (low[0] + high[0]) / 2, cy = (low[1] + high[1]) / 2, mesh = new Mesh();
  for (let i = 0; i < points.length; i += 9) {
    // Up is y here, and the back of the printer is -z.
    const [a, b, c] = [0, 3, 6].map((k) => [points[i + k] - cx, points[i + k + 2] - low[2], cy - points[i + k + 1]]);
    const u = b.map((v, k) => v - a[k]), v = c.map((w, k) => w - a[k]);
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]], l = Math.hypot(...n);
    if (l) mesh.tri(a, b, c, ...Array(3).fill(n.map((w) => w / l)), [1, 1, 1]);
  }
  return solid(mesh);
}


// ---- The printers -------------------------------------------------------------------

// Toolhead, with the nozzle's tip at 0, 0, 0.
function toolhead(mesh, tip, shell, accent) {
  box(mesh, [0, 17, -2], [46, 50, 40], shell, { r: 7, bevel: 3 });
  box(mesh, [0, 25, 17.5], [34, 34, 3], 0x22262c, { r: 5, bevel: 0.8 });
  bar(mesh, [0, 41, 20], 'z', 1.2, 13, 0x3a4048);
  bar(mesh, [0, 41, 21], 'z', 1, 4.5, 0x14171b);
  box(mesh, [0, 61, 17.6], [18, 2.4, 3.4], accent, { r: 1, bevel: 0.4 });
  box(mesh, [0, 9, 0], [20, 9, 17], 0x2a2e34, { r: 2 });
  bar(mesh, [0, 66, -8], 'y', 16, 4, 0x30353c);
  bar(tip, [0, 9, 0], 'y', -4, 5, 0xc9a24a, { n: 12 });
  bar(tip, [0, 5, 0], 'y', -5, 5, 0xc9a24a, { end: 1, n: 12 });
}

function plate(mesh, frame, hex) {
  box(mesh, [0, -3, 0], [222, 3, 222], hex, { r: 7, bevel: 0.6 });
  box(frame, [0, -9, 0], [214, 6, 214], 0x8d949d, { r: 5 });
  // Grid lines, a hair above the plate.
  const line = (x, z, w, d) => plane(mesh, [[x, 0.12, z], [x + w, 0.12, z], [x + w, 0.12, z + d], [x, 0.12, z + d]], [0, 1, 0], 0x6d6a5c);
  for (let i = -4; i <= 4; i++) { line(i * 25 - 0.3, -103, 0.6, 206); line(-103, i * 25 - 0.3, 206, 0.6); }
}

// A roll of filament on its side's edge, facing +x.
function spool(mesh, x, y, z, hex) {
  bar(mesh, [x, y + 36, z], 'x', 4, 36, 0x2b2f35, { n: 36 });
  bar(mesh, [x + 4, y + 36, z], 'x', 22, 30, hex, { n: 36 });
  bar(mesh, [x + 26, y + 36, z], 'x', 4, 36, 0x2b2f35, { n: 36 });
  bar(mesh, [x + 30, y + 36, z], 'x', 0.6, 29, hex, { n: 36 });
  bar(mesh, [x + 30.6, y + 36, z], 'x', 0.6, 12, 0x2b2f35, { n: 24 });
}

function open(g) {
  const body = 0xd9dcdf, dark = 0x3b4149;
  // A workbench in a workshop: shelves of filament at the far end, a window on the right.
  plane(g.fixed, [[-640, -62, -420], [600, -62, -420], [600, -62, 900], [-640, -62, 900]], [0, 1, 0], 0x9b7654);
  plane(g.fixed, [[-640, -62, -420], [-640, -62, 900], [-640, 900, 900], [-640, 900, -420]], [1, 0, 0], 0xa3afb6);
  plane(g.fixed, [[-640, -62, -420], [600, -62, -420], [600, 900, -420], [-640, 900, -420]], [0, 0, 1], 0xb7c1c6);
  box(g.fixed, [-330, 40, -418], [330, 330, 8], 0xf1f2f0, { r: 2 });
  box(g.lamp, [-330, 52, -413], [306, 306, 4], 0xdcebf5, { r: 1 });
  box(g.fixed, [-330, 52, -410], [8, 306, 5], 0xf1f2f0, { r: 1 });
  for (const z of [-90, 190, 470]) box(g.fixed, [-590, -62, z], [70, 480, 10], 0x3f5563, { r: 2 });
  for (const y of [20, 150, 280]) box(g.fixed, [-590, y, 190], [84, 9, 580], 0xd98142, { r: 2 });
  [0x2f9c95, 0xe9b949, 0xd9604c].forEach((hex, i) => spool(g.fixed, -600, 29, -45 + i * 78, hex));
  [0x6c7fc4, 0xe8e6df, 0x59a86b].forEach((hex, i) => spool(g.fixed, -600, 159, 235 + i * 78, hex));
  box(g.fixed, [-590, 29, 330], [66, 62, 120], 0x4fa9b8, { r: 8 });
  box(g.fixed, [-590, 159, 40], [66, 78, 150], 0xb98d62, { r: 3 });
  box(g.fixed, [-590, -62, 60], [66, 58, 130], 0x59636c, { r: 5 });
  box(g.fixed, [-590, 289, 100], [66, 60, 170], 0x7d8b95, { r: 5 });
  // Base, uprights and the rails the bed slides on.
  box(g.fixed, [0, -60, -22], [250, 34, 260], body, { r: 16, bevel: 4 });
  box(g.fixed, [0, -27, 0], [30, 10, 300], dark, { r: 3 });
  box(g.fixed, [-60, -22, 0], [8, 6, 330], 0x9aa1a9, { r: 2 });
  box(g.fixed, [60, -22, 0], [8, 6, 330], 0x9aa1a9, { r: 2 });
  for (const x of [-150, 150]) {
    box(g.fixed, [x, -60, -52], [44, 46, 74], body, { r: 9, bevel: 3 });
    box(g.fixed, [x, -20, -52], [26, 300, 32], body, { r: 5, bevel: 2 });
    box(g.fixed, [x - Math.sign(x) * 13.2, 0, -52], [1.6, 270, 10], dark, { r: 0.6, bevel: 0.3 });
  }
  box(g.fixed, [0, 268, -52], [326, 24, 32], body, { r: 6, bevel: 2 });
  plate(g.plate, g.bed, 0x4a473e);
  box(g.bed, [0, -16, 0], [150, 7, 120], dark);
  // The beam goes up with the part; the head runs along it.
  box(g.gantry, [0, 26, -45], [318, 24, 18], dark, { r: 3 });
  box(g.gantry, [0, 36, -35.6], [300, 4, 2], 0xb4bac2, { r: 1, bevel: 0.4 });
  for (const x of [-150, 150]) box(g.gantry, [x, 14, -48], [40, 48, 48], 0x2b3037, { r: 6, bevel: 2 });
  toolhead(g.head, g.tip, 0xe8eaec, 0x35b6a6);
  box(g.head, [0, 22, -28], [38, 32, 16], dark);
  // The side the camera sees: a vent, a few slots and a label.
  for (let i = 0; i < 4; i++) box(g.head, [22.8, 48 - i * 4, -4], [1.2, 2, 18], 0x3a4048, { r: 0.5, bevel: 0.3 });
  for (let i = 0; i < 4; i++) box(g.head, [22.8, 24, 2 - i * 4], [1.2, 9, 1.8], 0x3a4048, { r: 0.5, bevel: 0.3 });
  box(g.head, [22.8, 20.5, 8], [1.2, 2.4, 9], 0x35b6a6, { r: 0.5, bevel: 0.3 });
}

function enclosed(g) {
  const panel = 0x3d434b, frame = 0x23272c, metal = 0xa9b0b8;
  const wallAt = (corners, normal, hex) => plane(g.fixed, corners, normal, hex);
  wallAt([[-172, -250, -150], [172, -250, -150], [172, 150, -150], [-172, 150, -150]], [0, 0, 1], panel);
  wallAt([[172, -250, -150], [172, -250, 260], [172, 150, 260], [172, 150, -150]], [-1, 0, 0], 0x4a515a);
  wallAt([[-172, -250, -150], [-172, -250, 260], [-172, 150, 260], [-172, 150, -150]], [1, 0, 0], 0x4a515a);
  wallAt([[-172, -250, -150], [172, -250, -150], [172, -250, 260], [-172, -250, 260]], [0, 1, 0], 0x2b2f35);
  // Side window, posts, and the ribs and vent of the back wall.
  box(g.fixed, [171, -190, 40], [2, 200, 200], 0x7f97a6, { r: 0.8, bevel: 0.4 });
  for (const x of [-164, 164]) box(g.fixed, [x, -250, -142], [16, 400, 16], frame, { r: 3 });
  for (let i = 0; i < 6; i++) box(g.fixed, [-70, -66 - i * 9, -149], [96, 4, 3], frame, { r: 1, bevel: 0.6 });
  box(g.fixed, [70, -110, -148], [62, 62, 5], frame, { r: 8 });
  bar(g.fixed, [70, -79, -143], 'z', 1.4, 25, 0x59616b, { n: 30 });
  bar(g.fixed, [70, -79, -141.6], 'z', 1.4, 8, frame);
  for (const x of [-100, 100]) {
    bar(g.fixed, [x, -250, -132], 'y', 400, 4, metal);
    bar(g.fixed, [x + Math.sign(x) * 22, -250, -132], 'y', 400, 5, 0xc3c9cf);
  }
  // Rails along the sides, for the beam to run on.
  for (const x of [-156, 156]) box(g.fixed, [x, 34, 10], [14, 12, 310], metal, { r: 2 });
  box(g.lamp, [0, 78, -146], [250, 5, 5], 0xffffff, { r: 2 });
  plate(g.plate, g.bed, 0x55503f);
  for (const x of [-78, 78]) box(g.bed, [x, -20, -34], [14, 11, 180], frame);
  box(g.bed, [0, -22, -124], [252, 14, 20], frame);
  box(g.bed, [0, -7, 112], [54, 4, 14], 0x8d949d);
  box(g.gantry, [0, 31, -34], [302, 15, 14], 0x1d2024, { r: 3 });
  for (const x of [-150, 150]) box(g.gantry, [x, 26, -34], [22, 26, 42], frame);
  toolhead(g.head, g.tip, 0x4c535c, 0xf08a3c);
  box(g.head, [0, 24, -27], [38, 28, 14], frame);
}

// Meshes by what moves together: fixed, bed and plate, gantry, head and tip.
function printer(kind) {
  const key = `printer:${kind}`;
  if (!built.has(key)) {
    const groups = Object.fromEntries(['fixed', 'lamp', 'bed', 'plate', 'gantry', 'head', 'tip'].map((name) => [name, new Mesh()]));
    (kind === 'open' ? open : enclosed)(groups);
    built.set(key, groups);
  }
  return built.get(key);
}

// ---- Motion -------------------------------------------------------------------------

// Where the nozzle is over the plate: printing at a point of the part, or parked.
const parked = (kind, height, finished) =>
  kind === 'open' ? { x: -112, z: finished ? -62 : 0, h: Math.max(height + 12, 30) } : { x: 112, z: -76, h: height + (finished ? 30 : 6) };

// Moves for the nozzle to be at x, z over the plate, h above it: on an open
// printer the bed goes back and forth and the beam up; on an enclosed one the
// beam goes back and forth and the bed down.
function pose(kind, { x, z, h }) {
  return kind === 'open'
    ? { bed: [0, 0, -z], gantry: [0, h, 0], head: [x, h, 0] }
    : { bed: [0, -h, 0], gantry: [0, 0, z], head: [x, 0, z] };
}

// Where the camera is, with the nozzle h above the plate.
function camera(kind, h) {
  const { from, at, fov } = CAMERAS[kind], up = kind === 'open' ? h : 0;
  return { from: [from[0], from[1] + up, from[2]], at: [at[0], at[1] + up, at[2]], fov };
}

// 0 at room temperature, 1 when hot.
const heat = (cur, hot) => Math.min(1, Math.max(0, ((cur || 0) - 30) / (hot - 30)));
const glow = (temps) => ({
  tip: [1.0, 0.24, 0.04].map((v) => v * 0.9 * heat(temps?.nozzle?.cur, 220)),
  plate: [0.022, 0.006, 0.001].map((v) => v * heat(temps?.bed?.cur, 60)),
});

module.exports = { camera, LIGHTS, linear, partFor, part, spans, stl, printer, parked, pose, glow };

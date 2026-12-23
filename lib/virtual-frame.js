// Draws the virtual printer (lib/virtual-printer.js) without a GPU: the pictures
// for the simulator's timelapses, and its camera in browsers without WebGL.
const { camera, LIGHTS, part, printer, parked, pose, glow, linear } = require('./virtual-printer');
const { png } = require('../slicer/thumbnail');

const W = 640, H = 360, SS = 2; // drawn at twice the size, then averaged
const SHADOW = 512, REACH = 210; // shadow map size, and half the width it covers
const NEAR = 5;

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a) => { const l = Math.hypot(...a) || 1; return a.map((v) => v / l); };
function basis(from, at) {
  const back = norm(sub(from, at)), right = norm(cross([0, 1, 0], back));
  return { from, right, up: cross(back, right), back };
}

const GAMMA = new Uint8Array(4096).map((_, i) => {
  const v = i / 4095;
  return Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
});

// What each pixel shows: nearness (1 / distance), color, own light, and how much
// it faces the sky and the sun. Lighting comes last, once shadows are known.
class Canvas {
  constructor(w, h) {
    this.w = w; this.h = h;
    this.near = new Float32Array(w * h);
    this.color = new Float32Array(w * h * 3);
    this.own = new Float32Array(w * h * 3);
    this.sky = new Float32Array(w * h);
    this.sun = new Float32Array(w * h);
  }

  copy(other) { for (const key of ['near', 'color', 'own', 'sky', 'sun']) this[key].set(other[key]); return this; }
}

// Fills one triangle; `put(pixel, a, b, c)` gets each pixel's share of the corners.
function raster(w, h, ax, ay, bx, by, cx, cy, put) {
  const area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
  if (Math.abs(area) < 1e-9) return;
  const x0 = Math.max(0, Math.ceil(Math.min(ax, bx, cx) - 0.5)), x1 = Math.min(w - 1, Math.floor(Math.max(ax, bx, cx) - 0.5));
  const y0 = Math.max(0, Math.ceil(Math.min(ay, by, cy) - 0.5)), y1 = Math.min(h - 1, Math.floor(Math.max(ay, by, cy) - 0.5));
  // Shares change by the same step from one pixel to the next.
  const du = (by - cy) / area, dv = (cy - ay) / area;
  for (let y = y0; y <= y1; y++) {
    const px = x0 + 0.5, py = y + 0.5;
    let u = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area;
    let v = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area;
    // Only the stretch of the row inside all three sides.
    let from = 0, to = x1 - x0;
    for (const [value, step] of [[u, du], [v, dv], [1 - u - v, -du - dv]]) {
      if (step > 0) from = Math.max(from, Math.ceil(-value / step));
      else if (step < 0) to = Math.min(to, Math.floor(value / -step));
      else if (value < 0) to = -1;
    }
    u += du * from; v += dv * from;
    for (let x = x0 + from; x <= x0 + to; x++, u += du, v += dv) put(y * w + x, u, v, 1 - u - v);
  }
}

const focal = (fov, h) => h / 2 / Math.tan((fov * Math.PI) / 360);

function draw(canvas, view, scale, sunDir, { mesh, at = [0, 0, 0], count = mesh.count, tint = [1, 1, 1], own = [0, 0, 0] }) {
  const { w, h, near, color, own: ownOut, sky, sun } = canvas, P = mesh.position, N = mesh.normal, C = mesh.color;
  const corner = (i) => {
    const p = [P[i * 3] + at[0] - view.from[0], P[i * 3 + 1] + at[1] - view.from[1], P[i * 3 + 2] + at[2] - view.from[2]];
    return { p, x: dot(p, view.right), y: dot(p, view.up), d: -dot(p, view.back), sky: N[i * 3 + 1] * 0.5 + 0.5,
      sun: Math.max(0, N[i * 3] * sunDir[0] + N[i * 3 + 1] * sunDir[1] + N[i * 3 + 2] * sunDir[2]) };
  };
  const mix = (a, b, t) => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, d: NEAR, sky: a.sky + (b.sky - a.sky) * t, sun: a.sun + (b.sun - a.sun) * t });
  for (let i = 0; i < count; i += 3) {
    let points = [corner(i), corner(i + 1), corner(i + 2)];
    // Away from the camera: not seen.
    if (dot(cross(sub(points[1].p, points[0].p), sub(points[2].p, points[0].p)), points[0].p) >= 0) continue;
    if (points.some((p) => p.d < NEAR)) {
      points = points.flatMap((a, k) => {
        const b = points[(k + 1) % 3], out = a.d >= NEAR ? [a] : [];
        if (a.d >= NEAR !== b.d >= NEAR) out.push(mix(a, b, (NEAR - a.d) / (b.d - a.d)));
        return out;
      });
      if (points.length < 3) continue;
    }
    const r = C[i * 3] * tint[0], g = C[i * 3 + 1] * tint[1], bl = C[i * 3 + 2] * tint[2];
    for (const p of points) { p.sx = w / 2 + (p.x / p.d) * scale; p.sy = h / 2 - (p.y / p.d) * scale; }
    for (let k = 2; k < points.length; k++) {
      const a = points[0], b = points[k - 1], c = points[k], ia = 1 / a.d, ib = 1 / b.d, ic = 1 / c.d;
      raster(w, h, a.sx, a.sy, b.sx, b.sy, c.sx, c.sy, (j, u, v, t) => {
        const close = u * ia + v * ib + t * ic;
        if (close <= near[j]) return;
        near[j] = close;
        color[j * 3] = r; color[j * 3 + 1] = g; color[j * 3 + 2] = bl;
        ownOut[j * 3] = own[0]; ownOut[j * 3 + 1] = own[1]; ownOut[j * 3 + 2] = own[2];
        sky[j] = (u * a.sky * ia + v * b.sky * ib + t * c.sky * ic) / close;
        sun[j] = (u * a.sun * ia + v * b.sun * ib + t * c.sun * ic) / close;
      });
    }
  }
}

const shadowScale = SHADOW / 2 / REACH;
function castShadow(map, view, { mesh, at = [0, 0, 0], count = mesh.count }) {
  const P = mesh.position, q = [0, 0, 0];
  const corner = (i) => {
    for (let k = 0; k < 3; k++) q[k] = P[i * 3 + k] + at[k] - view.from[k];
    return [SHADOW / 2 + dot(q, view.right) * shadowScale, SHADOW / 2 - dot(q, view.up) * shadowScale, dot(q, view.back)];
  };
  for (let i = 0; i < count; i += 3) {
    const a = corner(i), b = corner(i + 1), c = corner(i + 2);
    raster(SHADOW, SHADOW, a[0], a[1], b[0], b[1], c[0], c[1], (j, u, v, t) => {
      const z = u * a[2] + v * b[2] + t * c[2];
      if (z > map[j]) map[j] = z;
    });
  }
}

// What never moves is drawn again only when the camera has moved.
const backdrops = new Map();
function backdrop(kind, view, scale, sunView) {
  const groups = printer(kind), from = view.from.join();
  if (!backdrops.has(kind)) {
    const map = new Float32Array(SHADOW * SHADOW).fill(-1e9);
    castShadow(map, sunView, { mesh: groups.fixed });
    backdrops.set(kind, { map, canvas: new Canvas(W * SS, H * SS), work: new Canvas(W * SS, H * SS) });
  }
  const kept = backdrops.get(kind);
  if (kept.from !== from) {
    kept.from = from;
    kept.canvas.near.fill(0);
    draw(kept.canvas, view, scale, sunView.back, { mesh: groups.fixed });
    draw(kept.canvas, view, scale, sunView.back, { mesh: groups.lamp });
  }
  return kept;
}

// scene: { kind, part, color: [r, g, b], cut: 0-1 }; `model` replaces the ready-made part. Returns a PNG.
// `still` parks the head, so that a timelapse shows the part growing in place.
function drawFrame({ scene, model = scene.part && part(scene.part), finished = false, light = true, temps, still = false, time = Date.now() }) {
  const { kind } = scene, groups = printer(kind), sunView = basis(LIGHTS[kind].sun, [0, 0, 0]);
  const height = model ? scene.cut * model.height : 0;
  let spot = parked(kind, height, finished);
  if (height && !still) {
    const path = model.path(height), [x, z] = path.at(((time / 1000) * 70) / path.length);
    spot = { x, z, h: height };
  }
  const { from, at: target, fov } = camera(kind, spot.h), view = basis(from, target), scale = focal(fov, H * SS);
  const at = pose(kind, spot), warm = glow(temps), tint = (scene.color || [224, 136, 58]).map((v) => linear(v / 255));
  const moving = [
    { mesh: groups.bed, at: at.bed }, { mesh: groups.plate, at: at.bed, own: warm.plate },
    { mesh: groups.gantry, at: at.gantry }, { mesh: groups.head, at: at.head }, { mesh: groups.tip, at: at.head, own: warm.tip },
    ...(height ? [{ mesh: model.below(height), at: at.bed, tint }, { mesh: model.cap(height), at: at.bed, tint }] : []),
  ];
  const base = backdrop(kind, view, scale, sunView), canvas = base.work.copy(base.canvas), map = base.map.slice();
  for (const item of moving) { draw(canvas, view, scale, sunView.back, item); castShadow(map, sunView, item); }
  return png(W, H, develop(canvas, map, { kind, light, view, scale, sunView }));
}

function develop({ w, h, near, color, own, sky, sun }, map, { kind, light, view, scale, sunView }) {
  const lamp = { ...LIGHTS[kind], ...(light ? {} : LIGHTS.off) }, out = Buffer.alloc(W * H * 4);
  const skyPower = lamp.skyPower / Math.PI, sunPower = lamp.sunPower / Math.PI;
  const { sky: above, ground: below } = lamp;
  // Along a sun axis, a pixel is at start + distance * (step[0] * right + step[1] * up + step[2]).
  const along = (axis) => ({ start: dot(sub(view.from, sunView.from), axis), step: [dot(view.right, axis) / scale, dot(view.up, axis) / scale, -dot(view.back, axis)] });
  const mapX = along(sunView.right), mapY = along(sunView.up), mapZ = along(sunView.back);
  const place = ({ start, step }, u, v, d) => start + d * (step[0] * u + step[1] * v + step[2]);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < SS * SS; k++) {
        const sx = x * SS + (k % SS), sy = y * SS + Math.floor(k / SS), j = sy * w + sx;
        if (!near[j]) continue;
        let lit = sun[j] * sunPower;
        if (lit > 0) {
          const d = 1 / near[j], u = sx + 0.5 - w / 2, v = h / 2 - sy - 0.5;
          const mx = Math.floor(SHADOW / 2 + place(mapX, u, v, d) * shadowScale), my = Math.floor(SHADOW / 2 - place(mapY, u, v, d) * shadowScale);
          if (mx > 0 && my > 0 && mx < SHADOW - 1 && my < SHADOW - 1) {
            const z = place(mapZ, u, v, d) + 2.5, m = my * SHADOW + mx;
            lit *= ((map[m] <= z) + (map[m + 1] <= z) + (map[m - 1] <= z) + (map[m + SHADOW] <= z) + (map[m - SHADOW] <= z)) / 5;
          }
        }
        const s = sky[j], c = j * 3;
        r += Math.min(1, color[c] * ((below[0] + (above[0] - below[0]) * s) * skyPower + lit) + own[c]);
        g += Math.min(1, color[c + 1] * ((below[1] + (above[1] - below[1]) * s) * skyPower + lit) + own[c + 1]);
        b += Math.min(1, color[c + 2] * ((below[2] + (above[2] - below[2]) * s) * skyPower + lit) + own[c + 2]);
      }
      // Darker toward the corners, like a small lens.
      const dx = (x - W / 2) / W, dy = (y - H / 2) / H, o = (y * W + x) * 4;
      const fade = ((1 - Math.max(0, dx * dx + dy * dy - 0.12) * 1.1) / (SS * SS)) * 4095;
      out[o] = GAMMA[Math.floor(r * fade)]; out[o + 1] = GAMMA[Math.floor(g * fade)]; out[o + 2] = GAMMA[Math.floor(b * fade)]; out[o + 3] = 255;
    }
  }
  return out;
}

module.exports = { drawFrame };

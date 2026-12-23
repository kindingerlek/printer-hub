// The simulator's camera: the scene in lib/virtual-printer.js, drawn with three.js.
// One WebGL renderer draws every open camera and copies each picture to its own
// canvas, as browsers allow only a few WebGL contexts per page.
import * as THREE from 'three';
import {
  camera as cameraAt,
  LIGHTS,
  glow,
  linear,
  parked,
  part,
  pose,
  printer,
  stl,
} from '../../lib/virtual-printer.js';

const FPS = 24;
const MAX_WIDTH = 1280;
const HEAD_SPEED = 70; // mm/s along the outline, slow enough to follow by eye
const views = new Set();
let renderer = null;
let unavailable = false;
let frame = 0;
let last = 0;

function start() {
  if (renderer || unavailable) return !!renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(1);
    renderer.localClippingEnabled = true;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    // Pictures drawn before a lost context comes back would be blank.
    renderer.domElement.addEventListener('webglcontextrestored', () => views.forEach((view) => (view.shown = '')));
  } catch {
    unavailable = true;
  }
  return !!renderer;
}

// ---- Scenes: one per kind of printer, with the part swapped in ----------------------

const geometries = new WeakMap();
function geometry(mesh) {
  if (!geometries.has(mesh)) {
    const made = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'color'])
      made.setAttribute(name, new THREE.Float32BufferAttribute(mesh[name], 3));
    geometries.set(mesh, made);
  }
  return geometries.get(mesh);
}

const stages = new Map();
function stage(kind) {
  if (stages.has(kind)) return stages.get(kind);
  const scene = new THREE.Scene();
  const parts = {};
  const add = (name, shape, options) => {
    const mesh = new THREE.Mesh(shape, new THREE.MeshLambertMaterial({ vertexColors: true, ...options }));
    mesh.castShadow = name !== 'lamp';
    mesh.receiveShadow = true;
    mesh.frustumCulled = false;
    scene.add(mesh);
    parts[name] = mesh;
  };
  for (const [name, mesh] of Object.entries(printer(kind))) add(name, geometry(mesh));
  const plane = new THREE.Plane(new THREE.Vector3(0, -1, 0));
  add('part', new THREE.BufferGeometry(), { clippingPlanes: [plane], clipShadows: true, side: THREE.DoubleSide });
  add('top', new THREE.BufferGeometry());
  parts.top.castShadow = false;
  const sky = new THREE.HemisphereLight();
  const sun = new THREE.DirectionalLight();
  sun.position.set(...LIGHTS[kind].sun);
  sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, { left: -210, right: 210, top: 210, bottom: -210, near: 1, far: 900 });
  sun.shadow.normalBias = 1.2;
  scene.add(sky, sun);
  const camera = new THREE.PerspectiveCamera(cameraAt(kind, 0).fov, 16 / 9, 5, 4000);
  const made = { scene, camera, parts, sky, sun, plane, cut: '' };
  stages.set(kind, made);
  return made;
}

function light({ sky, sun }, kind, on) {
  const lamp = { ...LIGHTS[kind], ...(on ? {} : LIGHTS.off) };
  sky.color.setRGB(...lamp.sky);
  sky.groundColor.setRGB(...lamp.ground);
  sky.intensity = lamp.skyPower;
  sun.intensity = lamp.sunPower;
}

// The model is whole; the GPU leaves out what isn't printed yet.
function setPart(made, model, height, color, bed) {
  const { parts } = made;
  parts.part.visible = parts.top.visible = height > 0;
  if (!height) return;
  parts.part.geometry = geometry(model.mesh);
  made.plane.constant = bed + height + (height < model.height ? 0 : 1);
  const tint = color.map((v) => linear(v / 255));
  parts.part.material.color.setRGB(...tint);
  parts.top.material.color.setRGB(...tint);
  if (made.model !== model || made.cut !== height) {
    parts.top.geometry.dispose();
    parts.top.geometry = geometry(model.cap(height));
    Object.assign(made, { model, cut: height });
  }
}

// ---- What each camera shows ---------------------------------------------------------

const PRINTING = new Set(['printing', 'pausing']);
const fallback = { kind: 'enclosed', part: null, color: [224, 136, 58], cut: 0 };

// The library's model of the running print, where the hub has one the person may see.
// Undefined while it loads, null if there is none.
const models = new Map();
function loaded(id, key) {
  const url = `/api/printers/${encodeURIComponent(id)}/model?key=${encodeURIComponent(key)}`;
  if (!models.has(url)) {
    if (models.size > 3) {
      const [oldest, gone] = models.entries().next().value;
      if (gone) geometries.get(gone.mesh)?.dispose();
      models.delete(oldest);
    }
    models.set(url, undefined);
    fetch(url)
      .then(async (res) => (res.ok ? stl(new Uint8Array(await res.arrayBuffer())) : null))
      .catch(() => null)
      .then((model) => {
        models.set(url, model);
        // It may still be on its way.
        if (!model) window.setTimeout(() => models.get(url) === null && models.delete(url), 5000);
      });
  }
  return models.get(url);
}
function modelOf(state) {
  const { part: name, model } = state.scene || fallback;
  if (!state.job) return null; // a cleared print leaves the plate empty
  const own = model ? loaded(state.id, model) : null;
  return own === undefined ? null : own || (name ? part(name) : null);
}

// Moves a view along by `dt` seconds. The part is cut at the layer the G-code says is
// being printed, and the head follows the model's outline there.
function advance(view, state, dt) {
  const scene = state.scene || fallback;
  const model = modelOf(state);
  const height = model ? (scene.cut || 0) * model.height : 0;
  let spot = parked(scene.kind, height, state.status === 'completed');
  const printing = height && state.online && PRINTING.has(state.status);
  if (printing) {
    if (view.model !== model || view.cut !== height)
      Object.assign(view, { model, cut: height, path: model.path(height) });
    view.along = (view.along + (dt * HEAD_SPEED) / view.path.length) % 1;
    const [x, z] = view.path.at(view.along);
    spot = { x, z, h: height };
  }
  if (!view.spot || view.kind !== scene.kind) view.spot = { ...spot };
  view.kind = scene.kind;
  const ease = 1 - Math.exp(-dt * (printing ? 14 : 5));
  for (const axis of ['x', 'z', 'h']) {
    view.spot[axis] += (spot[axis] - view.spot[axis]) * ease;
    if (Math.abs(spot[axis] - view.spot[axis]) < 0.02) view.spot[axis] = spot[axis];
  }
  // The nozzle never dips into the part on its way up.
  if (printing) view.spot.h = Math.max(view.spot.h, height);
  return { scene, model, height };
}

function draw(view, dt) {
  const state = view.state();
  const canvas = view.canvas;
  if (!state) return;
  const width = Math.min(
    MAX_WIDTH,
    Math.max(320, Math.round((canvas.clientWidth * Math.min(2, devicePixelRatio)) / 16) * 16)
  );
  const height = Math.round((width * 9) / 16);
  const { scene, model, height: cut } = advance(view, state, dt);
  const warm = glow(state.temps);
  const on = state.light !== false;
  // Nothing moved since the last picture: leave it.
  const { x, z, h } = view.spot;
  const heat = [...warm.tip, ...warm.plate].map((v) => v.toFixed(3));
  const shown = [
    width,
    scene.kind,
    model ? `${state.job.file} ${scene.model}` : '',
    cut,
    scene.color,
    on,
    heat,
    x.toFixed(2),
    z.toFixed(2),
    h.toFixed(2),
  ].join();
  if (shown === view.shown || renderer.getContext().isContextLost()) return;
  const made = stage(scene.kind);
  const at = pose(scene.kind, view.spot);
  const eye = cameraAt(scene.kind, view.spot.h);
  made.camera.position.set(...eye.from);
  made.camera.lookAt(...eye.at);
  light(made, scene.kind, on);
  setPart(made, model, cut, scene.color, at.bed[1]);
  for (const key of ['bed', 'plate', 'part', 'top']) made.parts[key].position.set(...at.bed);
  made.parts.gantry.position.set(...at.gantry);
  for (const key of ['head', 'tip']) made.parts[key].position.set(...at.head);
  made.parts.tip.material.emissive.setRGB(...warm.tip);
  made.parts.plate.material.emissive.setRGB(...warm.plate);
  made.parts.lamp.material.emissive.setScalar(on ? 0.9 : 0);
  const size = renderer.getSize(new THREE.Vector2());
  if (size.x !== width || size.y !== height) renderer.setSize(width, height, false);
  renderer.render(made.scene, made.camera);
  const resized = canvas.width !== width;
  if (resized) Object.assign(canvas, { width, height });
  const paint = canvas.getContext('2d', { alpha: false });
  paint.drawImage(renderer.domElement, 0, 0);
  // Darker toward the corners, like a small lens.
  if (resized || !view.lens) {
    view.lens = paint.createRadialGradient(width / 2, height / 2, height * 0.45, width / 2, height / 2, width * 0.62);
    view.lens.addColorStop(0, 'rgb(0 0 0 / 0)');
    view.lens.addColorStop(1, 'rgb(0 0 0 / 0.3)');
  }
  paint.fillStyle = view.lens;
  paint.fillRect(0, 0, width, height);
  const first = !view.shown;
  view.shown = shown;
  if (first) view.onPicture();
  if (resized) view.onResize();
}

function tick(now) {
  frame = requestAnimationFrame(tick);
  if (now - last < 1000 / FPS - 2) return;
  const dt = Math.min(0.2, (now - last) / 1000);
  last = now;
  for (const view of views) if (view.visible) draw(view, dt);
}

const seen = new IntersectionObserver((entries) => {
  for (const entry of entries)
    for (const view of views) if (view.canvas === entry.target) view.visible = entry.isIntersecting;
});

// Shows a printer in a canvas; `state()` gives its latest state. Returns null
// without WebGL.
function open(canvas, { state, onPicture, onResize }) {
  if (!start()) return null;
  const view = { canvas, state, onPicture, onResize, visible: true, along: 0, shown: '' };
  views.add(view);
  seen.observe(canvas);
  if (!frame) {
    last = performance.now();
    frame = requestAnimationFrame(tick);
  }
  return {
    close() {
      views.delete(view);
      seen.unobserve(canvas);
      if (!views.size) {
        cancelAnimationFrame(frame);
        frame = 0;
      }
    },
  };
}

window.VirtualCamera = { open };

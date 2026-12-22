const cards = new Map(); // id -> { el, state, camKind, player }

function toast(message, bad = false) {
  window.dispatchEvent(new CustomEvent('hub:toast', { detail: { message, bad } }));
}

async function api(path, opts = {}) {
  const res = await fetch(path, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: opts.body ? { 'Content-Type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) Account.toLogin();
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

// ---- Camera ---------------------------------------------------------------------

// Removing an <img> doesn't end its MJPEG download; blank the source first, or
// leaked streams pile up until the browser's per-host connection limit stalls
// every other request to the hub.
function stopMedia(el) {
  if (el.tagName === 'IMG') { el.onload = el.onerror = null; el.src = 'data:,'; }
  else if (el.tagName === 'VIDEO') { el.removeAttribute('src'); el.load(); }
  el.remove();
}

// ---- Camera crop: show only part of the frame (set per printer in the control
// panel). The image is scaled and shifted so the crop fills the box.
const cropObserver = new ResizeObserver((entries) => entries.forEach((e) => layoutCrop(e.target)));

function setCrop(cam, crop) {
  const key = crop ? [crop.x, crop.y, crop.w, crop.h].join(',') : '';
  if (cam.dataset.crop === key) return;
  cam.dataset.crop = key;
  cam.crop = crop || null;
  cam.classList.toggle('cropped', !!crop);
  if (crop) cropObserver.observe(cam); else cropObserver.unobserve(cam);
  layoutCrop(cam);
}

function layoutCrop(cam) {
  const media = cam.querySelector(':scope > img, :scope > video');
  if (!media) return;
  const crop = cam.crop;
  const sw = media.naturalWidth || media.videoWidth, sh = media.naturalHeight || media.videoHeight;
  if (!crop || !sw || !sh) { media.removeAttribute('style'); return; }
  // On an upright phone the picture only gets the top of the screen (CameraOverlay).
  const cw = cam.clientWidth, ch = cam.stage || cam.clientHeight;
  const k = Math.min(cw / (crop.w * sw), ch / (crop.h * sh));
  Object.assign(media.style, {
    position: 'absolute', maxWidth: 'none', objectFit: 'fill',
    width: `${sw * k}px`, height: `${sh * k}px`,
    left: `${(cw - crop.w * sw * k) / 2 - crop.x * sw * k}px`,
    top: `${(ch - crop.h * sh * k) / 2 - crop.y * sh * k}px`,
    // The box doesn't clip it there, so cut away what's outside the crop.
    clipPath: cam.stage
      ? `inset(${crop.y * 100}% ${(1 - crop.x - crop.w) * 100}% ${(1 - crop.y - crop.h) * 100}% ${crop.x * 100}%)` : '',
  });
}

// Stop a card's (or the control view's) camera and forget what was mounted, so
// the next mountCamera() starts it afresh.
function stopCamera(card) {
  const cam = card.el.querySelector('.cam');
  card.player?.destroy();
  card.player = null;
  cam.querySelectorAll('img, video').forEach(stopMedia);
  cam.classList.remove('has-feed');
  card.camKind = undefined;
}

function mountCamera(card) {
  const { el, state } = card;
  const cam = el.querySelector('.cam');
  // Live updates keep coming while the page is in the background; the
  // visibilitychange handler starts the camera when it is shown again.
  if (document.hidden || card.camKind === state.camera) return;
  stopCamera(card);
  card.camKind = state.camera;
  if (!state.camera) return;

  const src = `/api/printers/${encodeURIComponent(state.id)}/camera`;
  if (state.camera === 'mjpeg') {
    const img = new Image();
    img.alt = `${state.name} camera`;
    img.onload = () => { cam.classList.add('has-feed'); layoutCrop(cam); };
    img.onerror = () => fallbackSnapshots(card);
    img.src = src;
    cam.prepend(img);
  } else if (state.camera === 'flv') {
    // Browsers that can't play FLV (iPhones before iOS 17.1) get still pictures.
    if (!window.mpegts?.isSupported()) { fallbackSnapshots(card); return; }
    const video = document.createElement('video');
    video.muted = true; video.autoplay = true; video.playsInline = true;
    video.setAttribute('playsinline', ''); video.setAttribute('muted', '');
    cam.prepend(video);
    const player = mpegts.createPlayer({ type: 'flv', isLive: true, url: src }, { enableStashBuffer: false, liveBufferLatencyChasing: true });
    player.attachMediaElement(video);
    player.on(mpegts.Events.ERROR, () => fallbackSnapshots(card));
    const shown = () => cam.classList.add('has-feed');
    video.addEventListener('playing', shown, { once: true });
    video.addEventListener('loadeddata', shown, { once: true }); // also when autoplay is blocked (iOS Low Power Mode)
    video.addEventListener('loadedmetadata', () => layoutCrop(cam));
    player.load();
    video.play().catch(() => {});
    card.player = { destroy: () => { player.destroy(); } };
  }
}

// When a live stream fails (or the browser can't play it), poll still snapshots
// instead, and try the stream again later.
function fallbackSnapshots(card) {
  const cam = card.el.querySelector('.cam');
  card.player?.destroy();
  cam.querySelectorAll('img, video').forEach(stopMedia);
  cam.classList.remove('has-feed');
  const img = new Image();
  img.alt = `${card.state.name} camera snapshot`;
  let failures = 0;
  img.onload = () => { cam.classList.add('has-feed'); layoutCrop(cam); failures = 0; };
  cam.prepend(img);
  const base = `/api/printers/${encodeURIComponent(card.state.id)}/snapshot`;
  let retryTimer = null;
  const refresh = () => { img.src = `${base}?t=${Date.now()}`; };
  img.onerror = () => { cam.classList.remove('has-feed'); failures++; };
  refresh();
  const timer = setInterval(() => {
    if (failures > 5) { clearInterval(timer); retry(); return; }
    refresh();
  }, 2000);
  const retry = () => { retryTimer = setTimeout(() => { card.camKind = null; mountCamera(card); }, 30000); };
  card.player = { destroy: () => { clearInterval(timer); clearTimeout(retryTimer); } };
}

// ---- Camera fullscreen. iPhones can't make a <div> fullscreen, so where the
// browser refuses, the camera fills the window instead.

function setWindowFull(cam, on) {
  cam.classList.toggle('window-full', on);
  document.body.classList.toggle('cam-window-full', on);
  window.dispatchEvent(new CustomEvent('hub:camera-fullscreen', { detail: { camera: cam, active: on } }));
  layoutCrop(cam);
}

function toggleFullscreen(cam) {
  if (cam.classList.contains('window-full')) { setWindowFull(cam, false); return; }
  const current = document.fullscreenElement || document.webkitFullscreenElement;
  if (current) { (document.exitFullscreen || document.webkitExitFullscreen).call(document); return; }
  const request = cam.requestFullscreen || cam.webkitRequestFullscreen;
  const enabled = document.fullscreenEnabled || document.webkitFullscreenEnabled;
  if (!request || !enabled) { setWindowFull(cam, true); return; }
  try { Promise.resolve(request.call(cam)).catch(() => setWindowFull(cam, true)); }
  catch { setWindowFull(cam, true); }
}

function exitWindowFull() {
  document.querySelectorAll('.cam.window-full').forEach((cam) => setWindowFull(cam, false));
}
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') exitWindowFull(); });

// Phones drop camera connections while the page is in the background and the
// picture freezes when it comes back. Stop streams while hidden (saves data and
// battery too) and start the visible view's afresh on return.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    cards.forEach((card) => { if (card.el) stopCamera(card); });
    Control.pauseCamera();
  } else if (!location.hash.startsWith('#control/')) {
    cards.forEach((card) => { if (card.el) mountCamera(card); });
  } else {
    Control.resumeCamera();
  }
});

// ---- Cards ----------------------------------------------------------------------

function render(state) {
  let card = cards.get(state.id);
  const added = !card;
  if (!card) { card = { state, el: null, player: null, camKind: undefined }; cards.set(state.id, card); }
  const previous = card.state;
  card.state = state;
  if (card.el) {
    setCrop(card.el.querySelector('.cam'), state.cameraCrop);
    if (!location.hash.startsWith('#control/')) mountCamera(card);
    else stopCamera(card);
  }
  Control.onState(state);
  if (added && pendingControl === state.id) { pendingControl = null; setTimeout(() => Control.open(state.id)); }
  if (added || previous.online !== state.online || previous.status !== state.status) Files.renderLibrary();
  window.dispatchEvent(new CustomEvent('hub:printers', { detail: [...cards.values()].map((c) => c.state) }));
}

function setPrinters(list) {
  const ids = new Set(list.map((p) => p.id));
  for (const [id, card] of cards) {
    if (ids.has(id)) continue;
    if (card.el) stopCamera(card);
    cards.delete(id);
    if (Control.printerId === id && location.hash.startsWith('#control')) location.hash = '#printers';
  }
  list.forEach(render);
  window.dispatchEvent(new CustomEvent('hub:printers', { detail: [...cards.values()].map((c) => c.state) }));
}

window.PrinterDashboard = {
  list: () => [...cards.values()].map((c) => c.state),
  attach(id, el) {
    const card = cards.get(id);
    if (!card) return;
    card.el = el;
    setCrop(el.querySelector('.cam'), card.state.cameraCrop);
    if (!location.hash.startsWith('#control/')) mountCamera(card);
  },
  detach(id, el) { const card = cards.get(id); if (card?.el === el) { stopCamera(card); card.el = null; } },
  fullscreen(id) { const card = cards.get(id); if (card?.el) toggleFullscreen(card.el.querySelector('.cam')); },
  openFiles(id) { Files.openPrinterFiles(id); },
  confirmCancel(id, go) { const card = cards.get(id); if (card) confirmCancel(card, go); },
  recording: (id) => Timelapses.recording(id),
};

// ---- Dialogs --------------------------------------------------------------------

function confirmCancel(card, go) {
  window.dispatchEvent(new CustomEvent('hub:confirm-cancel', { detail: { name: card.state.name, file: card.state.job?.file, confirm: go } }));
}

// ---- Views ----------------------------------------------------------------------

function showView() {
  exitWindowFull();
  // The old Totals page is now a tab of the job log.
  if (location.hash === '#totals') { history.replaceState(null, '', '#jobs/items'); window.dispatchEvent(new Event('hashchange')); return; }
  const [view, arg] = (location.hash.slice(1) || 'printers').split('/');
  const known = ['printers', 'control', 'library', 'jobs', 'timelapses', 'account', 'settings', 'users', 'storage', 'profiles', 'spools', 'maintenance', 'statement', 'requests'].includes(view) ? view : 'printers';
  if (known === 'control') {
    // Printers arrive over SSE; open once the card exists.
    const id = decodeURIComponent(arg || '');
    if (cards.has(id)) Control.open(id); else pendingControl = id;
  } else {
    Control.close();
  }
  if (known === 'library') Files.renderLibrary();
}
let pendingControl = null;

// The disk report, shared by the pages that show it. Pass true after files change.
let storageCache = null;
function storageInfo(fresh) {
  if (fresh || !storageCache || Date.now() - storageCache.at > 30000) {
    storageCache = { at: Date.now(), report: api('/api/storage') };
    storageCache.report.catch(() => { storageCache = null; });
  }
  return storageCache.report;
}

window.addEventListener('hashchange', showView);

// ---- Live updates ---------------------------------------------------------------

function connect() {
  const es = new EventSource('/api/events');
  es.addEventListener('snapshot', (e) => { window.HubChrome.update({ live: true }); setPrinters(JSON.parse(e.data)); });
  es.addEventListener('printers', (e) => setPrinters(JSON.parse(e.data)));
  es.addEventListener('timelapses', (e) => Timelapses.setAll(JSON.parse(e.data)));
  es.addEventListener('printer', (e) => render(JSON.parse(e.data)));
  es.addEventListener('jobs', (e) => window.dispatchEvent(new CustomEvent('hub:jobs', { detail: JSON.parse(e.data) })));
  es.addEventListener('job', (e) => window.dispatchEvent(new CustomEvent('hub:job', { detail: JSON.parse(e.data) })));
  es.addEventListener('library', (e) => Files.setLibrary(JSON.parse(e.data)));
  es.addEventListener('folders', (e) => Files.setFolders(JSON.parse(e.data)));
  es.addEventListener('spools', (e) => Control.setSpools(JSON.parse(e.data)));
  // These only say that something changed; the pages ask again for the details.
  for (const name of ['maintenance', 'notifications']) es.addEventListener(name, () => window.dispatchEvent(new Event(`hub:${name}`)));
  // Anything missed while the connection was down.
  es.addEventListener('snapshot', () => window.dispatchEvent(new Event('hub:notifications')));
  es.addEventListener('spoolman-change', () => window.dispatchEvent(new Event('hub:spoolman-change')));
  es.onerror = async () => {
    window.HubChrome.update({ live: false }); // EventSource reconnects on its own...
    // ...unless the session ended (signed out elsewhere, or the account was removed).
    if (!(await Account.load())) es.close();
  };
}

// Signed-in check first; the sign-in page sends the browser back here after.
Account.load().then((me) => { if (me) { showView(); connect(); } });

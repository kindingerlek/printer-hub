// Keeps a camera's live picture going. A stream can end, fail or just go quiet
// without the browser saying so; each of those counts as lost and is reconnected.
const CameraFeed = (() => {
  const STALL_MS = 15000; // nothing new for this long: the stream is dead
  const RETRY_MS = [1000, 2000, 5000, 10000, 20000, 30000];
  const STILL_MS = 2000;
  const MAX_FRAME = 16 * 1024 * 1024;

  // Splits a multipart/x-mixed-replace stream into its pictures.
  function mjpegParser(contentType, onFrame) {
    // Some cameras include the leading dashes in the header, some don't.
    const name = (/boundary="?([^";]+)"?/i.exec(contentType)?.[1] || '').trim().replace(/^-+/, '');
    const delimiter = new TextEncoder().encode(`--${name}`);
    let buffer = new Uint8Array(0);
    let part = null; // { type, length } once a part's headers are read
    let searched = 0;
    const find = (bytes, from) => {
      for (let i = buffer.indexOf(bytes[0], from); i !== -1; i = buffer.indexOf(bytes[0], i + 1)) {
        if (i + bytes.length > buffer.length) return -1;
        let n = 1;
        while (n < bytes.length && buffer[i + n] === bytes[n]) n++;
        if (n === bytes.length) return i;
      }
      return -1;
    };
    const take = (end, next = end) => {
      const taken = buffer.slice(0, end);
      buffer = buffer.subarray(next);
      searched = 0;
      return taken;
    };
    const HEAD_END = new Uint8Array([13, 10, 13, 10]);
    return (chunk) => {
      const joined = new Uint8Array(buffer.length + chunk.length);
      joined.set(buffer);
      joined.set(chunk, buffer.length);
      buffer = joined;
      for (;;) {
        if (!part) {
          let start = 0;
          while (buffer[start] === 13 || buffer[start] === 10) start++;
          if (start) take(start);
          const end = find(HEAD_END, 0);
          if (end === -1) break;
          const head = new TextDecoder().decode(take(end, end + 4));
          part = {
            type: /^content-type:\s*(image\/[\w.+-]+)/im.exec(head)?.[1] || 'image/jpeg',
            length: Number(/^content-length:\s*(\d+)/im.exec(head)?.[1]) || 0,
          };
        }
        const end = part.length ? (buffer.length >= part.length ? part.length : -1) : find(delimiter, searched);
        if (end === -1) { searched = Math.max(0, buffer.length - delimiter.length); break; }
        const { type } = part;
        part = null;
        const frame = take(end);
        if (frame.length) onFrame(frame, type);
      }
      if (buffer.length > MAX_FRAME) throw new Error('Not a camera stream');
    };
  }

  // Reconnects `live` whenever it is lost, sooner at first and then less often.
  // The last picture stays up for the first try; after that `stills` fills in
  // until the stream is back. Both are functions that return { close }.
  function supervise({ live, stills, retryMs = RETRY_MS, stableMs = 10000 }) {
    let source = null, fallback = null, timer = null, attempts = 0, closed = false;
    const useStills = () => { fallback ??= stills(); };
    function connect() {
      clearTimeout(timer);
      timer = null;
      source?.close();
      let current = true, shownAt = 0;
      const stream = live({
        onPicture() {
          if (!current || shownAt) return;
          shownAt = Date.now();
          fallback?.close();
          fallback = null;
        },
        onLost() {
          if (!current) return;
          current = false;
          // One that dies right after starting shouldn't be hammered.
          if (shownAt && Date.now() - shownAt >= stableMs) attempts = 0;
          timer = setTimeout(connect, retryMs[Math.min(attempts, retryMs.length - 1)]);
          attempts++;
          if (!shownAt || attempts > 1) useStills();
        },
      });
      source = { close() { current = false; stream.close(); } };
    }
    if (live) connect(); else useStills();
    return {
      retryNow() { if (timer && !closed) { attempts = 0; connect(); } },
      destroy() { closed = true; clearTimeout(timer); timer = null; source?.close(); fallback?.close(); },
    };
  }

  // The pictures in a camera box. New ones wait, invisible, until they have
  // something to show, so changing over never blanks the camera.
  function mediaBox(cam, { layout, stopMedia }) {
    let shown = null;
    const setFeed = (on) => {
      if (cam.classList.contains('has-feed') === on) return;
      cam.classList.toggle('has-feed', on);
      cam.dispatchEvent(new Event('hub:camera-feed'));
    };
    return {
      add(el) {
        el.classList.add('cam-pending');
        if (shown) shown.after(el); else cam.prepend(el);
      },
      show(el) {
        if (shown && shown !== el) stopMedia(shown);
        shown = el;
        el.classList.remove('cam-pending');
        setFeed(true);
        layout();
      },
      isShown: (el) => shown === el,
      remove(el) { if (shown !== el) stopMedia(el); }, // the last picture stays until something replaces it
      // Back to "No camera"; `keep` stays, hidden, to try again.
      blank(keep) {
        if (shown && shown === keep) keep.classList.add('cam-pending');
        else if (shown) stopMedia(shown);
        shown = null;
        setFeed(false);
      },
      layout,
    };
  }

  // Read with fetch rather than an <img>, which can't tell a stalled stream from a still scene.
  function openMjpeg(src, box, alt, { onPicture, onLost }) {
    const img = new Image();
    img.alt = alt;
    box.add(img);
    const request = new AbortController();
    let last = Date.now(), url = null, next = null, busy = false, over = false, width = 0;
    const end = () => {
      if (over) return;
      over = true;
      clearInterval(watch);
      request.abort();
    };
    const lost = () => { if (!over) { end(); onLost(); } };
    const watch = setInterval(() => { if (Date.now() - last > STALL_MS) lost(); }, 1000);
    const draw = (blob) => {
      if (busy) { next = blob; return; } // a slow device skips frames instead of falling behind
      busy = true;
      const old = url;
      url = URL.createObjectURL(blob);
      const loaded = (ok) => {
        if (old) URL.revokeObjectURL(old);
        busy = false;
        if (over) { URL.revokeObjectURL(url); return; }
        if (ok) {
          last = Date.now();
          if (!box.isShown(img)) { box.show(img); onPicture(); } else if (img.naturalWidth !== width) box.layout();
          width = img.naturalWidth;
        }
        if (next) { const blob = next; next = null; draw(blob); }
      };
      img.onload = () => loaded(true);
      img.onerror = () => loaded(false);
      img.src = url;
    };
    (async () => {
      const res = await fetch(src, { signal: request.signal, cache: 'no-store' });
      const type = res.headers.get('content-type') || '';
      if (!res.ok || !/^multipart\//i.test(type)) throw new Error('No live stream');
      const parse = mjpegParser(type, (frame, kind) => draw(new Blob([frame], { type: kind })));
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done || over) break;
        parse(value);
      }
    })().catch(() => {}).then(lost);
    return { close() { end(); if (!busy && url) URL.revokeObjectURL(url); box.remove(img); } };
  }

  function openFlv(src, box, { onPicture, onLost }) {
    const video = document.createElement('video');
    video.muted = true; video.autoplay = true; video.playsInline = true;
    video.setAttribute('playsinline', ''); video.setAttribute('muted', '');
    box.add(video);
    const player = mpegts.createPlayer({ type: 'flv', isLive: true, url: src }, { enableStashBuffer: false, liveBufferLatencyChasing: true });
    let over = false, destroyed = false, end = 0, time = 0;
    let lastData = Date.now(), lastMove = Date.now();
    const destroy = () => { if (!destroyed) { destroyed = true; player.destroy(); } };
    const lost = () => {
      if (over) return;
      over = true;
      clearInterval(watch);
      freeze();
      onLost();
    };
    // Closing the player blanks the video, so leave its last frame in its place.
    function freeze() {
      if (!box.isShown(video) || !video.videoWidth) { destroy(); return; }
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      canvas.getContext('2d').drawImage(video, 0, 0);
      const img = new Image();
      img.alt = '';
      img.onload = () => {
        const wanted = box.isShown(video);
        destroy(); // before the video goes, or the player trips over it
        if (wanted) { box.add(img); box.show(img); }
      };
      img.onerror = destroy;
      img.src = canvas.toDataURL('image/jpeg', 0.85);
    }
    const watch = setInterval(() => {
      const now = Date.now();
      const { buffered } = video;
      const newest = buffered.length ? buffered.end(buffered.length - 1) : 0;
      if (newest !== end) { end = newest; lastData = now; }
      // Paused is autoplay being blocked (iOS Low Power Mode), not a dead stream.
      if (video.currentTime !== time || video.paused) { time = video.currentTime; lastMove = now; }
      if (video.paused) video.play().catch(() => {});
      if (now - lastData > STALL_MS || now - lastMove > STALL_MS) lost();
    }, 1000);
    const shown = () => { if (!over && !box.isShown(video)) { box.show(video); onPicture(); } };
    video.addEventListener('playing', shown);
    video.addEventListener('loadeddata', shown); // also when autoplay is blocked
    video.addEventListener('resize', () => box.layout());
    player.attachMediaElement(video);
    player.on(mpegts.Events.ERROR, lost);
    player.on(mpegts.Events.LOADING_COMPLETE, lost); // the camera ended a stream that has no end
    player.load();
    video.play().catch(() => {});
    return { close() { over = true; clearInterval(watch); destroy(); box.remove(video); } };
  }

  // Still pictures, for when there is no stream (or the browser can't play it).
  function openStills(src, box, alt) {
    const img = new Image();
    img.alt = alt;
    box.add(img);
    let timer = null, failures = 0;
    const done = (ok) => {
      clearTimeout(timer);
      if (ok) { failures = 0; if (box.isShown(img)) box.layout(); else box.show(img); }
      else if (++failures > 1 || !box.isShown(img)) box.blank(img); // one miss keeps the last picture
      timer = setTimeout(refresh, Math.min(30000, STILL_MS * (failures + 1)));
    };
    function refresh() {
      timer = setTimeout(() => done(false), STALL_MS);
      img.src = `${src}?t=${Date.now()}`;
    }
    img.onload = () => done(true);
    img.onerror = () => done(false);
    refresh();
    return { close() { clearTimeout(timer); img.onload = img.onerror = null; box.remove(img); } };
  }

  // The simulator's camera: a 3D scene drawn here (frontend/camera/virtual-camera.js).
  function openVirtual(box, alt, state) {
    const canvas = document.createElement('canvas');
    canvas.setAttribute('role', 'img');
    canvas.setAttribute('aria-label', alt);
    const view = window.VirtualCamera?.open(canvas, { state, onPicture: () => box.show(canvas), onResize: () => box.layout() });
    if (!view) return null;
    box.add(canvas);
    return { retryNow() {}, destroy() { view.close(); box.remove(canvas); box.blank(); } };
  }

  // kind: 'mjpeg', 'flv' or 'virtual'; `state` gives a virtual one the printer's latest. Returns { retryNow, destroy }.
  function start(cam, { id, name, kind, state, layout, stopMedia }) {
    const box = mediaBox(cam, { layout, stopMedia });
    // Without WebGL, the hub's own pictures of the scene come as MJPEG.
    const virtual = kind === 'virtual' && openVirtual(box, `${name} camera`, state);
    if (virtual) return virtual;
    const base = `/api/printers/${encodeURIComponent(id)}`;
    // Browsers that can't play FLV (iPhones before iOS 17.1) get still pictures.
    const live = kind === 'flv'
      ? (window.mpegts?.isSupported() ? (on) => openFlv(`${base}/camera`, box, on) : null)
      : (on) => openMjpeg(`${base}/camera`, box, `${name} camera`, on);
    const feed = supervise({ live, stills: () => openStills(`${base}/snapshot`, box, `${name} camera snapshot`) });
    return { retryNow: feed.retryNow, destroy() { feed.destroy(); box.blank(); } };
  }

  return { start, supervise, mjpegParser };
})();
if (typeof module !== 'undefined') module.exports = CameraFeed;

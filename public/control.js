// Camera and roll integrations shared with the React printer control view.
const Control = (() => {
  let root = null;
  const view = { el: null, state: null, camKind: undefined, player: null };
  let printerId = null;
  let cropping = false;
  let spools = [];
  const visible = () => location.hash.startsWith('#control/');
  function stop() { if (view.el) stopCamera(view); }
  function open(id) {
    if (!cards.has(id)) { location.hash = '#printers'; return; }
    if (printerId !== id) { stop(); printerId = id; view.camKind = undefined; }
    view.state = cards.get(id).state;
    if (view.el && visible()) { mountCamera(view); if (!cropping) setCrop(root.querySelector('.ctl-cam'), view.state.cameraCrop); }
  }
  function close() { stop(); }
  function onState(state) {
    if (state.id !== printerId) return;
    view.state = state;
    if (view.el && visible()) { mountCamera(view); if (!cropping) setCrop(root.querySelector('.ctl-cam'), state.cameraCrop); }
  }
  function openRoll(mode, state, slot, roll) {
    window.dispatchEvent(new CustomEvent('hub:roll', { detail: { mode, state, slot, roll } }));
  }

  function setSpools(list) { spools = list; window.dispatchEvent(new Event('hub:spools')); }
  window.ControlBridge = {
    attach(element, id) {
      root = element; view.el = element; printerId = id; view.state = cards.get(id)?.state || null;
      cropping = false;
      if (view.state && visible()) { mountCamera(view); setCrop(root.querySelector('.ctl-cam'), view.state.cameraCrop); }
    },
    detach(element) { if (view.el !== element) return; stop(); view.el = null; root = null; cropping = false; },
    fullscreen() { if (root) toggleFullscreen(root.querySelector('.ctl-cam')); },
    reloadCamera: () => (view.el && view.state ? reloadCamera(view) : Promise.resolve(false)),
    editingCrop(value) { cropping = value; },
    applyCrop(crop) { if (root) setCrop(root.querySelector('.ctl-cam'), crop); },
    savedCrop(crop) { if (view.state) view.state.cameraCrop = crop; },
    spools: () => spools,
    openRoll,
  };
  return { open, close, setSpools, onState, get printerId() { return printerId; }, pauseCamera: stop, retryCamera: () => view.player?.retryNow(),
    resumeCamera: () => { if (view.el && view.state && visible()) mountCamera(view); } };
})();

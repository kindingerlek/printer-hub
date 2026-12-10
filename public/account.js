// Session and connection state shared with the React application.
const chromeState = { user: null, hub: null, slicer: null, live: false };
window.HubChrome = {
  snapshot: () => ({ ...chromeState }),
  update(patch) { Object.assign(chromeState, patch); window.dispatchEvent(new Event('hub:chrome')); },
};
const Account = (() => {
  let me = null;
  function toLogin() { location.replace(`/login${location.hash ? `?next=${encodeURIComponent(location.hash)}` : ''}`); }
  async function load() {
    const res = await fetch('/api/auth/me').catch(() => null);
    if (!res || !res.ok) { if (me) return me; await new Promise((resolve) => setTimeout(resolve, 3000)); return load(); }
    const data = await res.json().catch(() => ({}));
    if (!data.user) { toLogin(); return null; }
    me = data.user;
    document.body.dataset.role = me.role;
    window.HubChrome.update({ user: me, hub: data.hub || null });
    if (data.hub) api('/api/slicer').then((slicer) => window.HubChrome.update({ slicer })).catch(() => {});
    return me;
  }
  return { load, toLogin, get user() { return me; } };
})();

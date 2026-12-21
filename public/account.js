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
    // Access changed while the page was open: start again without the old data.
    if (me && JSON.stringify([me.role, me.permissions]) !== JSON.stringify([data.user.role, data.user.permissions])) {
      location.reload();
      return null;
    }
    me = data.user;
    window.HubChrome.update({ user: me, hub: data.hub || null });
    if (data.hub && me.permissions.claims['library:view']) api('/api/slicer').then((slicer) => window.HubChrome.update({ slicer })).catch(() => {});
    return me;
  }
  return { load, toLogin, get user() { return me; } };
})();

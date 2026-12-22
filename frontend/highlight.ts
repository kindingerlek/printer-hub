// Opens what a notification is about and points it out on its page. Whatever can
// be the subject of one carries its own link in `data-link`.
const WAIT_MS = 8000;
let latest = 0;

function flash(element: Element) {
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  element.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' });
  // Animated from here, since a class would be lost when the row is redrawn.
  const lit = {
    backgroundColor: 'color-mix(in srgb, var(--accent) 24%, transparent)',
    outline: '2px solid var(--accent)',
    outlineOffset: '-2px',
  };
  element.animate([lit, { ...lit, offset: 0.6 }, { outline: '2px solid transparent', outlineOffset: '-2px' }], {
    duration: 3000,
    easing: 'ease-out',
  });
}

// The page may still be loading, so this waits for the item to show up.
function highlight(link: string) {
  const mine = ++latest;
  const until = Date.now() + WAIT_MS;
  const look = () => {
    if (mine !== latest || location.hash !== link || Date.now() > until) return;
    const element = document.querySelector(`[data-link="${CSS.escape(link)}"]`);
    if (element?.getClientRects().length) flash(element);
    else setTimeout(look, 100);
  };
  setTimeout(look, 100);
}

export function openItem(link: string) {
  // Already there: the page still has to bring the item back into view.
  if (location.hash === link) window.dispatchEvent(new Event('hashchange'));
  else location.hash = link;
  highlight(link);
}

// Push notifications clicked while a page is open, or that opened this one.
export function followPushes() {
  const url = new URL(location.href);
  if (url.searchParams.get('from') === 'notification') {
    history.replaceState(null, '', `/${url.hash}`);
    highlight(url.hash);
  }
  const open = (event: MessageEvent) => {
    if (event.data?.type === 'hub:open' && /^#[\w/%.-]+$/.test(event.data.link)) openItem(event.data.link);
  };
  navigator.serviceWorker?.addEventListener('message', open);
  return () => navigator.serviceWorker?.removeEventListener('message', open);
}

import { useLayoutEffect, type RefObject } from 'react';

// Keeps an open popover next to its button, below it or above when there's more room.
// `size` is anything that changes the height of the menu.
export function useMenuPlacement(
  button: RefObject<HTMLElement | null>,
  menu: RefObject<HTMLElement | null>,
  open: boolean,
  size?: unknown
) {
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (!button.current || !menu.current) return;
      const at = button.current.getBoundingClientRect(),
        size = menu.current.getBoundingClientRect();
      const below = at.bottom + 4 + size.height <= innerHeight || at.top < innerHeight - at.bottom;
      menu.current.style.top = `${Math.max(8, below ? at.bottom + 4 : at.top - 4 - size.height)}px`;
      menu.current.style.left = `${Math.max(8, Math.min(at.left, innerWidth - size.width - 8))}px`;
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [button, menu, open, size]);
}

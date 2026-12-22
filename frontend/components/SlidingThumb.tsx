import { useLayoutEffect, useRef } from 'react';

const SELECTED = ['current="page"', 'pressed="true"', 'selected="true"', 'checked="true"']
  .map((state) => `:scope > [aria-${state}]`)
  .join();

// The highlight of a `.seg`: goes first inside it and slides to the option marked as selected.
// Where the options don't fit and scroll sideways, the selected one is centered too.
export function SlidingThumb() {
  const thumb = useRef<HTMLSpanElement>(null);
  const place = useRef<() => void>(undefined);
  useLayoutEffect(() => {
    const element = thumb.current;
    const strip = element?.parentElement;
    if (!element || !strip) return;
    const watched = new WeakSet<Element>();
    let last: { option: HTMLElement | null; box: string } | undefined;
    const observer = new ResizeObserver(() => place.current?.());
    place.current = () => {
      for (const item of [strip, ...strip.children]) {
        if (item === element || watched.has(item)) continue;
        watched.add(item);
        observer.observe(item);
      }
      const option = strip.querySelector<HTMLElement>(SELECTED);
      const [x, y, width, height] = option
        ? [option.offsetLeft, option.offsetTop, option.offsetWidth, option.offsetHeight]
        : [0, 0, 0, 0];
      const box = [x, y, width, height, strip.clientWidth].join();
      if (last?.option === option && last.box === box) return;
      // Only a new choice slides: appearing or changing size doesn't.
      const slide = !!width && !!last?.option && last.option !== option && !last.box.startsWith('0,0,0,0');
      last = { option, box };
      element.style.transition = slide ? '' : 'none';
      element.style.width = `${width}px`;
      element.style.height = `${height}px`;
      element.style.transform = `translate(${x}px, ${y}px)`;
      if (!width || strip.scrollWidth <= strip.clientWidth) return;
      const calm = !slide || matchMedia('(prefers-reduced-motion: reduce)').matches;
      // Not scrollIntoView, which could move the page as well.
      strip.scrollTo({ left: x + width / 2 - strip.clientWidth / 2, behavior: calm ? 'instant' : 'smooth' });
    };
    place.current();
    return () => observer.disconnect();
  }, []);
  // The choice can change with any render of the options around it.
  useLayoutEffect(() => place.current?.());
  return <span ref={thumb} className="seg-thumb" aria-hidden="true" />;
}

import { useEffect, useRef, useState } from 'react';
export function FullscreenButton({ onClick }: { onClick: () => void }) {
  const element = useRef<HTMLButtonElement>(null),
    [full, setFull] = useState(false);
  useEffect(() => {
    const changed = (event: Event) => {
      const data = (event as CustomEvent<{ camera: HTMLElement; active: boolean }>).detail;
      if (element.current?.parentElement === data.camera) setFull(data.active);
    };
    window.addEventListener('hub:camera-fullscreen', changed);
    return () => window.removeEventListener('hub:camera-fullscreen', changed);
  }, []);
  return (
    <button
      ref={element}
      className="cam-full"
      type="button"
      title={full ? 'Close' : 'Fullscreen'}
      aria-label={full ? 'Close fullscreen camera' : 'Fullscreen camera'}
      onClick={onClick}
    >
      {full ? '✕' : '⤢'}
    </button>
  );
}

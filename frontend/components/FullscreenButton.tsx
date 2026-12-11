import i18n from '../i18n';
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
      title={full ? i18n.t('Close') : i18n.t('Fullscreen')}
      aria-label={full ? i18n.t('Close fullscreen camera') : i18n.t('Fullscreen camera')}
      onClick={onClick}
    >
      {full ? '✕' : '⤢'}
    </button>
  );
}

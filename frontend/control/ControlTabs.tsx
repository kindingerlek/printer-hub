import { useSyncExternalStore } from 'react';
import i18n from '../i18n';
import { SlidingThumb } from '../components/SlidingThumb';

export type ControlSection = 'move' | 'temperature' | 'filament' | 'files';

// Phones, upright or sideways. There the page shows one section at a time.
const phone = '(max-width: 600px), (max-height: 500px) and (max-width: 1000px) and (orientation: landscape)';
export const usePhone = () =>
  useSyncExternalStore(
    (changed) => {
      const query = window.matchMedia(phone);
      query.addEventListener('change', changed);
      return () => query.removeEventListener('change', changed);
    },
    () => window.matchMedia(phone).matches,
    () => false
  );

export const tabId = (id: ControlSection) => `ctl-tab-${id}`;
export const sectionId = (id: ControlSection) => `ctl-section-${id}`;

export function ControlTabs({
  sections,
  current,
  onSelect,
}: {
  sections: { id: ControlSection; label: string }[];
  current?: ControlSection;
  onSelect: (id: ControlSection) => void;
}) {
  const move = (event: React.KeyboardEvent) => {
    const at = sections.findIndex(({ id }) => id === current),
      last = sections.length - 1;
    const next = {
      ArrowLeft: at > 0 ? at - 1 : last,
      ArrowRight: at < last ? at + 1 : 0,
      Home: 0,
      End: last,
    }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    onSelect(sections[next].id);
    document.getElementById(tabId(sections[next].id))?.focus();
  };
  return (
    <div className="seg ctl-tabs" role="tablist" aria-label={i18n.t('Printer controls')} onKeyDown={move}>
      <SlidingThumb />
      {sections.map(({ id, label }) => (
        <button
          key={id}
          id={tabId(id)}
          type="button"
          role="tab"
          aria-selected={id === current}
          aria-controls={sectionId(id)}
          tabIndex={id === current ? 0 : -1}
          onClick={() => onSelect(id)}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

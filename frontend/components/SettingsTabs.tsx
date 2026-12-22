import i18n from '../i18n';
import { canOpen, currentUser } from '../permissions';

const settings = [
  ['settings', 'Printers'],
  ['users', 'Users'],
  ['storage', 'Storage'],
  ['profiles', 'Slicer profiles'],
  ['home-assistant', 'Home Assistant'],
] as const;

export function SectionTabs<T extends string>({
  current,
  tabs,
  label,
  onSelect,
  hrefFor,
}: {
  current: T;
  tabs: readonly (readonly [T, string])[];
  label: string;
  onSelect?: (id: T) => void;
  hrefFor?: (id: T) => string;
}) {
  return (
    <nav className="seg settings-tabs" aria-label={i18n.t(label)}>
      {tabs.map(([id, title]) => {
        const text = i18n.t(title);
        if (hrefFor)
          return (
            <a key={id} href={hrefFor(id)} aria-current={id === current ? 'page' : undefined}>
              {text}
            </a>
          );
        return onSelect ? (
          <button key={id} type="button" aria-pressed={id === current} onClick={() => onSelect(id)}>
            {text}
          </button>
        ) : (
          <a key={id} href={`#${id}`} aria-current={id === current ? 'page' : undefined}>
            {text}
          </a>
        );
      })}
    </nav>
  );
}

export function SettingsTabs({ current }: { current: (typeof settings)[number][0] }) {
  return (
    <SectionTabs
      current={current}
      tabs={settings.filter(([id]) => canOpen(currentUser(), id))}
      label="Settings sections"
      hrefFor={(id) => `#settings/${id === 'settings' ? 'printers' : id}`}
    />
  );
}

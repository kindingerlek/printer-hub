import i18n from '../i18n';

const settings = [
  ['settings', 'Printers'],
  ['users', 'Users'],
  ['storage', 'Storage'],
  ['profiles', 'Slicer profiles'],
] as const;

export function SectionTabs<T extends string>({
  current,
  tabs,
  label,
  onSelect,
}: {
  current: T;
  tabs: readonly (readonly [T, string])[];
  label: string;
  onSelect?: (id: T) => void;
}) {
  return (
    <nav className="seg settings-tabs" aria-label={i18n.t(label)}>
      {tabs.map(([id, title]) =>
        onSelect ? (
          <button key={id} type="button" aria-pressed={id === current} onClick={() => onSelect(id)}>
            {i18n.t(title)}
          </button>
        ) : (
          <a key={id} href={`#${id}`} aria-current={id === current ? 'page' : undefined}>
            {i18n.t(title)}
          </a>
        )
      )}
    </nav>
  );
}

export function SettingsTabs({ current }: { current: (typeof settings)[number][0] }) {
  return <SectionTabs current={current} tabs={settings} label="Settings sections" />;
}

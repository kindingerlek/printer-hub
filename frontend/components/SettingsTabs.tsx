import i18n from '../i18n';
export function SettingsTabs({ current }: { current: 'settings' | 'users' | 'storage' | 'profiles' }) {
  const tabs = [
    ['settings', 'Printers'],
    ['users', 'Users'],
    ['storage', 'Storage'],
    ['profiles', 'Slicer profiles'],
  ] as const;
  return (
    <nav className="seg settings-tabs" aria-label={i18n.t('Settings sections')}>
      {tabs.map(([id, label]) => (
        <a key={id} href={`#${id}`} aria-current={id === current ? 'page' : undefined}>
          {i18n.t(label)}
        </a>
      ))}
    </nav>
  );
}

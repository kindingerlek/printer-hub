export function SettingsTabs({ current }: { current: 'settings' | 'users' | 'storage' | 'profiles' }) {
  const tabs = [
    ['settings', 'Printers'],
    ['users', 'Users'],
    ['storage', 'Storage'],
    ['profiles', 'Slicer profiles'],
  ] as const;
  return (
    <nav className="seg settings-tabs" aria-label="Settings sections">
      {tabs.map(([id, label]) => (
        <a key={id} href={`#${id}`} aria-current={id === current ? 'page' : undefined}>
          {label}
        </a>
      ))}
    </nav>
  );
}

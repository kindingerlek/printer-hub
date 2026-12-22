import { useEffect, useRef, useState, type ReactNode } from 'react';

type MenuItem = { id: string; label: string; icon?: ReactNode; current?: boolean };
type MenuGroup = { id: string; label: string; icon: ReactNode } & (
  { items: MenuItem[]; href?: never; current?: never } | { href: string; current?: boolean; items?: never }
);

const Icon = ({ children }: { children: ReactNode }) => (
  <svg className="menu-icon" viewBox="0 0 24 24" aria-hidden="true">
    {children}
  </svg>
);

// Menus in the header; on a phone, styles.css pins the same element to the bottom of the screen.
export function MenuBar({ label, groups }: { label: string; groups: MenuGroup[] }) {
  const [open, setOpen] = useState<string | null>(null);
  const root = useRef<HTMLElement>(null);
  useEffect(() => {
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(null);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && open) {
        setOpen(null);
        root.current?.querySelector<HTMLButtonElement>(`[data-menu-trigger="${open}"]`)?.focus();
      }
    };
    const close = () => setOpen(null);
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    window.addEventListener('hashchange', close);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
      window.removeEventListener('hashchange', close);
    };
  }, [open]);
  return (
    <nav className="menu-bar" aria-label={label} ref={root}>
      {open && <div className="menu-scrim" onClick={() => setOpen(null)} />}
      {groups.map((group) => (
        <div className="menu-group" key={group.id}>
          {!group.items ? (
            <a
              className="menu-trigger"
              href={group.href}
              aria-current={group.current ? 'true' : undefined}
              onClick={() => setOpen(null)}
            >
              <Icon>{group.icon}</Icon>
              {group.label}
            </a>
          ) : (
            <>
              <button
                type="button"
                className="menu-trigger"
                data-menu-trigger={group.id}
                aria-expanded={open === group.id}
                aria-current={group.items.some((item) => item.current) ? 'true' : undefined}
                onClick={() => setOpen(open === group.id ? null : group.id)}
              >
                <Icon>{group.icon}</Icon>
                {group.label}
              </button>
              {open === group.id && (
                <div className="menu-popover">
                  {group.items.map((item) => (
                    <a
                      key={item.id}
                      href={`#${item.id}`}
                      aria-current={item.current ? 'page' : undefined}
                      onClick={() => setOpen(null)}
                    >
                      {item.icon && <Icon>{item.icon}</Icon>}
                      {item.label}
                    </a>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      ))}
    </nav>
  );
}

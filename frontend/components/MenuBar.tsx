import { useEffect, useRef, useState } from 'react';

type MenuItem = { id: string; label: string; current?: boolean };
type MenuGroup =
  | { id: string; label: string; items: MenuItem[]; href?: never; current?: never }
  | { id: string; label: string; href: string; current?: boolean; items?: never };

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
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', escape);
    };
  }, [open]);
  return (
    <nav className="menu-bar" aria-label={label} ref={root}>
      {groups.map((group) => (
        <div className="menu-group" key={group.id}>
          {!group.items ? (
            <a
              className="menu-trigger"
              href={group.href}
              aria-current={group.current ? 'true' : undefined}
              onClick={() => setOpen(null)}
            >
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

import { useId, useRef } from 'react';
import type { ReactNode } from 'react';

export type MenuAction = { label: string; run?: () => void; href?: string; danger?: boolean };

// A button that opens a panel. A popover, so the scrolling table can't cut it off.
export function Popover({
  label,
  content,
  className = 'btn small ghost icon',
  children,
}: {
  label: string;
  content: ReactNode;
  className?: string;
  children: (close: () => void) => ReactNode;
}) {
  const id = useId(),
    button = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  return (
    <>
      <button ref={button} type="button" className={className} title={label} aria-label={label} popoverTarget={id}>
        {content}
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        className="row-menu"
        onToggle={(event) => {
          if (event.newState !== 'open' || !button.current || !menu.current) return;
          const at = button.current.getBoundingClientRect(),
            size = menu.current.getBoundingClientRect();
          const below = at.bottom + 4 + size.height <= innerHeight;
          menu.current.style.top = `${Math.max(8, below ? at.bottom + 4 : at.top - 4 - size.height)}px`;
          menu.current.style.left = `${Math.max(8, at.right - size.width)}px`;
        }}
      >
        {children(() => menu.current?.hidePopover())}
      </div>
    </>
  );
}

// The less common actions of a row or folder.
// `note`: what a narrow row leaves out.
export function RowMenu({ label, actions, note }: { label: string; actions: MenuAction[]; note?: string }) {
  if (!actions.length) return null;
  return (
    <Popover label={label} content="⋯">
      {(close) => (
        <>
          {note && <p className="row-menu-note">{note}</p>}
          {actions.map((action) =>
            action.href ? (
              <a key={action.label} href={action.href} onClick={close}>
                {action.label}
              </a>
            ) : (
              <button
                key={action.label}
                type="button"
                className={action.danger ? 'danger' : undefined}
                onClick={() => {
                  close();
                  action.run?.();
                }}
              >
                {action.label}
              </button>
            )
          )}
        </>
      )}
    </Popover>
  );
}

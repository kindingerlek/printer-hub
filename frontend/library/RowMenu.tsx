import { useId, useRef } from 'react';

export type MenuAction = { label: string; run: () => void; danger?: boolean };

// A row's less common actions. A popover, so the scrolling table can't cut it off.
export function RowMenu({ label, actions }: { label: string; actions: MenuAction[] }) {
  const id = useId(),
    button = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null);
  if (!actions.length) return null;
  return (
    <>
      <button
        ref={button}
        type="button"
        className="btn small ghost icon"
        title={label}
        aria-label={label}
        popoverTarget={id}
      >
        ⋯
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
        {actions.map((action) => (
          <button
            key={action.label}
            type="button"
            className={action.danger ? 'danger' : undefined}
            onClick={() => {
              menu.current?.hidePopover();
              action.run();
            }}
          >
            {action.label}
          </button>
        ))}
      </div>
    </>
  );
}

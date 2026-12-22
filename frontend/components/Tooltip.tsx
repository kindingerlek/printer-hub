import { useId, useState } from 'react';
import type { ComponentPropsWithoutRef, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Button } from './Button';

// A tooltip that tables and dialogs with their own scrolling can't cut off.
// Spread `props` on the element it describes and render `tooltip` next to it.
export function useTooltip(text: string | null) {
  const id = useId();
  const [place, setPlace] = useState<{ left: number; top: number; below: boolean } | null>(null);
  const show = (element: Element) => {
    const rect = element.getBoundingClientRect();
    const below = rect.top < 60;
    const halfWidth = Math.min(130, (window.innerWidth - 24) / 2);
    setPlace({
      left: Math.max(halfWidth + 12, Math.min(window.innerWidth - halfWidth - 12, rect.left + rect.width / 2)),
      top: below ? rect.bottom + 8 : rect.top - 8,
      below,
    });
  };
  const hide = () => setPlace(null);
  const open = place && text;
  return {
    hide,
    props: {
      'aria-describedby': open ? id : undefined,
      onMouseEnter: (event: { currentTarget: Element }) => show(event.currentTarget),
      onMouseLeave: hide,
      // Not when focus comes back by itself, such as after closing a dialog.
      onFocus: (event: { currentTarget: Element }) => {
        if (event.currentTarget.matches(':focus-visible')) show(event.currentTarget);
      },
      onBlur: hide,
    },
    tooltip:
      open &&
      createPortal(
        <span
          id={id}
          role="tooltip"
          className={`job-tooltip${place.below ? ' below' : ''}`}
          style={{ left: place.left, top: place.top }}
        >
          {text}
        </span>,
        document.body
      ),
  };
}

export function IconButton({
  label,
  hint = label,
  onClick,
  children,
  ...rest
}: Omit<ComponentPropsWithoutRef<'button'>, 'children'> & { label: string; hint?: string; children: ReactNode }) {
  const { props, tooltip, hide } = useTooltip(hint);
  return (
    <>
      <Button
        {...rest}
        {...props}
        size="small"
        variant="ghost"
        className="job-icon-button"
        aria-label={label}
        onClick={(event) => {
          hide();
          onClick?.(event);
        }}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          {children}
        </svg>
      </Button>
      {tooltip}
    </>
  );
}

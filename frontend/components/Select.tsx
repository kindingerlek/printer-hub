import { useEffect, useId, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { search } from './SearchPicker';
import { useMenuPlacement } from './useMenuPlacement';

export type SelectOption<T extends string = string> = {
  id: T;
  text: string;
  icon?: ReactNode; // goes before the text
};

// The first option after `from` that starts with what was typed, going around the list.
export function typeAhead(options: SelectOption[], typed: string, from: number): number {
  const order = options.map((_, step) => (from + step) % options.length);
  const [found = -1] = search(order, typed, (index) => options[index].text.slice(0, typed.length));
  return found;
}

// A choice from a short list, in place of the browser's own <select>. The focus
// stays on the button. For long lists there's SearchPicker.
export function Select<T extends string>({
  label,
  options,
  value,
  pick,
  active = false,
}: {
  label: string;
  options: SelectOption<T>[];
  value: T;
  pick: (id: T) => void;
  active?: boolean; // points out a filter in use
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null),
    typed = useRef({ text: '', at: 0 });
  const [open, setOpen] = useState(false);
  const chosen = options.findIndex((option) => option.id === value);
  const [marked, setMarked] = useState(0);
  const current = Math.min(marked, options.length - 1);
  useMenuPlacement(button, menu, open, options.length);
  useEffect(() => {
    if (open) menu.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, current]);

  function show() {
    setMarked(Math.max(0, chosen));
    menu.current?.showPopover();
  }
  function choose(option: SelectOption<T>) {
    menu.current?.hidePopover();
    if (option.id !== value) pick(option.id);
  }
  function onKeyDown(event: KeyboardEvent) {
    if (event.metaKey || event.ctrlKey) return;
    const { key } = event;
    const last = options.length - 1;
    const typing = key.length === 1 && (key !== ' ' || Date.now() - typed.current.at < 700);
    if (key === 'Tab') return menu.current?.hidePopover();
    const steps: Record<string, number> = {
      ArrowDown: Math.min(current + 1, last),
      ArrowUp: Math.max(current - 1, 0),
      Home: 0,
      End: last,
    };
    if (!typing && key !== 'Enter' && key !== ' ' && !(key in steps)) return;
    event.preventDefault();
    if (!open) show();
    if (typing) {
      const now = Date.now();
      const text = (now - typed.current.at < 700 ? typed.current.text : '') + key;
      typed.current = { text, at: now };
      const from = open ? current : Math.max(0, chosen);
      const found = typeAhead(options, text, text.length === 1 ? from + 1 : from);
      if (found >= 0) setMarked(found);
    } else if (open) {
      if (key in steps) setMarked(steps[key]);
      else choose(options[current]);
    }
  }
  const content = (option: SelectOption<T>) => (
    <>
      {option.icon}
      <span>{option.text}</span>
    </>
  );
  return (
    <>
      <button
        ref={button}
        type="button"
        role="combobox"
        className="select"
        data-filtering={active || undefined}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={id}
        aria-activedescendant={open ? `${id}-${current}` : undefined}
        popoverTarget={id}
        onKeyDown={onKeyDown}
        // The space bar was already handled when pressed.
        onKeyUp={(event) => event.key === ' ' && event.preventDefault()}
      >
        {options[chosen] && content(options[chosen])}
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        role="listbox"
        aria-label={label}
        className="row-menu select-menu"
        onBeforeToggle={(event) => {
          if (event.newState !== 'open') return;
          setMarked(Math.max(0, chosen));
          event.currentTarget.style.minWidth = `${button.current?.offsetWidth ?? 0}px`;
        }}
        onMouseDown={(event) => event.preventDefault()} // keeps the focus on the button
        onToggle={(event) => setOpen(event.newState === 'open')}
      >
        {options.map((option, index) => (
          <div
            key={option.id}
            id={`${id}-${index}`}
            role="option"
            aria-selected={index === chosen}
            data-active={index === current}
            className="person-option"
            onPointerMove={() => setMarked(index)}
            onClick={() => choose(option)}
          >
            {content(option)}
          </div>
        ))}
      </div>
    </>
  );
}

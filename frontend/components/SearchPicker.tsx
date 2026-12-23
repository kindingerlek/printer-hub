import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';

export type PickerOption = { id: string; text: string; group?: string; content: ReactNode };

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

// The items with every word of the query somewhere in their text, ignoring case and accents.
export function search<T>(items: T[], query: string, text: (item: T) => string): T[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return items.filter((item) => words.every((word) => plain(text(item)).includes(word)));
}

// A button that opens a searchable list. A popover, so a scrolling table can't cut it off.
export function SearchPicker({
  label,
  options,
  placeholder,
  none,
  className = 'person-picker',
  menuClass = '',
  value,
  pick,
  busy = false,
  children,
}: {
  label: string;
  options: PickerOption[];
  placeholder: string;
  none: string; // shown when nothing matches
  className?: string;
  menuClass?: string;
  value?: string;
  pick: (id: string) => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null),
    menu = useRef<HTMLDivElement>(null),
    input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const matches = open ? search(options, query, (option) => option.text) : [];
  const current = Math.min(active, matches.length - 1);

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      if (!button.current || !menu.current) return;
      const at = button.current.getBoundingClientRect(),
        size = menu.current.getBoundingClientRect();
      const below = at.bottom + 4 + size.height <= innerHeight || at.top < innerHeight - at.bottom;
      menu.current.style.top = `${Math.max(8, below ? at.bottom + 4 : at.top - 4 - size.height)}px`;
      menu.current.style.left = `${Math.max(8, Math.min(at.left, innerWidth - size.width - 8))}px`;
    };
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [open, matches.length]);

  useEffect(() => {
    if (open) menu.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [open, current]);

  function choose(option: PickerOption) {
    menu.current?.hidePopover();
    if (option.id !== value) pick(option.id);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      if (matches.length) setActive((current + step + matches.length) % matches.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (matches[current]) choose(matches[current]);
    } else if (event.key === 'Tab') menu.current?.hidePopover();
  }

  return (
    <>
      <button
        ref={button}
        type="button"
        className={className}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-busy={busy}
        popoverTarget={busy ? undefined : id}
      >
        {children}
      </button>
      <div
        ref={menu}
        id={id}
        popover="auto"
        className={('row-menu person-menu ' + menuClass).trim()}
        onToggle={(event) => {
          const opened = event.newState === 'open';
          setOpen(opened);
          if (!opened) return;
          setQuery('');
          setActive(
            Math.max(
              0,
              options.findIndex((option) => option.id === value)
            )
          );
          input.current?.focus({ preventScroll: true });
        }}
      >
        <input
          ref={input}
          type="search"
          role="combobox"
          autoComplete="off"
          aria-label={label}
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={id + 'list'}
          aria-activedescendant={matches[current] ? id + matches[current].id : undefined}
          placeholder={placeholder}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        <div id={id + 'list'} role="listbox" aria-label={label} className="person-options">
          {matches.map((option, index) => (
            <Fragment key={option.id}>
              {option.group && option.group !== matches[index - 1]?.group && (
                <div role="presentation" className="picker-group">
                  {option.group}
                </div>
              )}
              <div
                id={id + option.id}
                role="option"
                aria-selected={option.id === value}
                data-active={index === current}
                className="person-option"
                onPointerMove={() => setActive(index)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(option)}
              >
                {option.content}
              </div>
            </Fragment>
          ))}
        </div>
        {open && !matches.length && <p role="status">{none}</p>}
      </div>
    </>
  );
}

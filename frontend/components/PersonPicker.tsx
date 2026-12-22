import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import { Avatar } from './Avatar';
import i18n from '../i18n';

export type PersonOption = { id: string; username: string };

const plain = (text: string) =>
  text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();

export function findPeople<T extends PersonOption>(people: T[], query: string): T[] {
  const words = plain(query).split(/\s+/).filter(Boolean);
  return people.filter((person) => words.every((word) => plain(person.username).includes(word)));
}

// A button that opens a searchable list of people. A popover, so a scrolling table can't cut it off.
export function PersonPicker({
  label,
  people,
  value,
  pick,
  busy = false,
  children,
}: {
  label: string;
  people: PersonOption[];
  value?: string;
  pick: (person: PersonOption) => void;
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
  const matches = open ? findPeople(people, query) : [];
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

  function choose(person: PersonOption) {
    menu.current?.hidePopover();
    if (person.id !== value) pick(person);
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
        className="person-picker"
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
        className="row-menu person-menu"
        onToggle={(event) => {
          const opened = event.newState === 'open';
          setOpen(opened);
          if (!opened) return;
          setQuery('');
          setActive(
            Math.max(
              0,
              people.findIndex((person) => person.id === value)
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
          placeholder={i18n.t('Search partners')}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        <div id={id + 'list'} role="listbox" aria-label={label} className="person-options">
          {matches.map((person, index) => (
            <div
              key={person.id}
              id={id + person.id}
              role="option"
              aria-selected={person.id === value}
              data-active={index === current}
              className="person-option"
              onPointerMove={() => setActive(index)}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(person)}
            >
              <Avatar id={person.id} name={person.username} />
              <span>{person.username}</span>
            </div>
          ))}
        </div>
        {open && !matches.length && <p role="status">{i18n.t('No partners found')}</p>}
      </div>
    </>
  );
}

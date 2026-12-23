import { useEffect, useRef, useState } from 'react';
import i18n from '../i18n';
import { formatNumber } from '../number';

export type SpoolOption = {
  value: string;
  name: string;
  detail?: string;
  color?: string | null;
  remaining?: number | null;
};
export function SpoolSelect({
  value,
  options,
  change,
  label,
  disabled = false,
}: {
  value: string;
  options: SpoolOption[];
  change: (value: string) => void;
  label: string;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false),
    [query, setQuery] = useState('');
  const root = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<'above' | 'below'>('below');
  useEffect(() => {
    const close = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', close);
    return () => document.removeEventListener('pointerdown', close);
  }, []);
  const selected = options.find((option) => option.value === value);
  const matches = options.filter((option) =>
    query
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .every((word) => `${option.name} ${option.detail || ''}`.toLowerCase().includes(word))
  );
  const row = (option: SpoolOption) => (
    <>
      <span
        className="roll-swatch"
        style={{
          background: /^#?[0-9a-f]{6}$/i.test(option.color || '') ? `#${option.color!.replace('#', '')}` : undefined,
        }}
      />
      <span className="roll-result-name">
        <strong>{option.name}</strong>
        {option.detail && <small>{option.detail}</small>}
      </span>
      {option.remaining != null && <span className="roll-result-meta">{formatNumber(option.remaining)} g</span>}
    </>
  );
  return (
    <div
      className="spool-select"
      ref={root}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && open) {
          event.preventDefault();
          event.stopPropagation();
          setOpen(false);
        }
      }}
    >
      <button
        type="button"
        className="spool-select-trigger"
        aria-label={label}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => {
          if (!open) {
            const box = root.current?.getBoundingClientRect();
            const container = root.current?.closest('.pd-body')?.getBoundingClientRect();
            if (box && container)
              setPlacement(
                container.bottom - box.bottom < 240 && box.top - container.top > container.bottom - box.bottom
                  ? 'above'
                  : 'below'
              );
          }
          setOpen(!open);
          setQuery('');
        }}
      >
        {selected ? row(selected) : <span className="spool-placeholder">{i18n.t('Select an option')}</span>}
        <span aria-hidden="true">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className={`spool-select-menu spool-select-${placement}`}>
          <input
            type="search"
            autoFocus
            aria-label={i18n.t('Search rolls')}
            placeholder={i18n.t('Search rolls')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="spool-select-results">
            {matches.map((option) => (
              <button
                type="button"
                className="roll-result"
                key={option.value}
                aria-pressed={value === option.value}
                onClick={() => {
                  change(option.value);
                  setOpen(false);
                }}
              >
                {row(option)}
              </button>
            ))}
            {!matches.length && <p className="roll-search-status">{i18n.t('No matching rolls')}</p>}
          </div>
        </div>
      )}
    </div>
  );
}

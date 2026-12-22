import type { CSSProperties, ReactNode } from 'react';

export type Segment<T extends string> = { id: T; label: ReactNode };

// A choice between a few views, in columns of the same width. The highlight
// slides to the one selected.
export function SegmentedControl<T extends string>({
  label,
  options,
  value,
  onChange,
  className = '',
}: {
  label: string;
  options: Segment<T>[];
  value: T;
  onChange: (id: T) => void;
  className?: string;
}) {
  const at = options.findIndex((option) => option.id === value);
  return (
    <div
      className={`seg segmented ${className}`.trim()}
      role="group"
      aria-label={label}
      style={{ '--segments': options.length, '--at': at } as CSSProperties}
    >
      {at >= 0 && <span className="segmented-thumb" aria-hidden="true" />}
      {options.map(({ id, label: text }) => (
        <button key={id} type="button" aria-pressed={id === value} onClick={() => onChange(id)}>
          {text}
        </button>
      ))}
    </div>
  );
}

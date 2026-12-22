import { useLayoutEffect, useRef, useState } from 'react';
import type { SelectHTMLAttributes } from 'react';
import { Avatar } from './Avatar';

// Keep native keyboard navigation, validation and form submission.
export function PersonSelect({ onChange, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  const ref = useRef<HTMLSelectElement>(null);
  const [person, setPerson] = useState({ id: '', name: '' });
  function sync() {
    const option = ref.current?.selectedOptions[0];
    const id = option?.dataset.personId || '';
    const name = option?.dataset.personName || '';
    if (name !== person.name || id !== person.id) setPerson({ id, name });
  }
  useLayoutEffect(sync);
  return (
    <span className="person-select">
      {person.name && <Avatar id={person.id} name={person.name} />}
      <select
        {...props}
        ref={ref}
        onChange={(event) => {
          sync();
          onChange?.(event);
        }}
      />
    </span>
  );
}

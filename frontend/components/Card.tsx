import { forwardRef } from 'react';
import type { ComponentPropsWithoutRef } from 'react';

// A card does not prescribe visual treatment; callers supply their layout class.
export const Card = forwardRef<HTMLElement, ComponentPropsWithoutRef<'article'>>(function Card(
  { className, ...props },
  ref
) {
  return <article {...props} ref={ref} className={className} />;
});

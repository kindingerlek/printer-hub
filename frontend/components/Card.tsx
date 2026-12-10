import type { ComponentPropsWithoutRef } from 'react';

// A card does not prescribe visual treatment; callers supply their layout class.
export function Card({ className, ...props }: ComponentPropsWithoutRef<'article'>) {
  return <article {...props} className={className} />;
}

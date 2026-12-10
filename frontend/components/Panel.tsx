import type { ComponentPropsWithoutRef, ReactNode } from 'react';

type PanelProps = ComponentPropsWithoutRef<'section'>;

function PanelRoot({ className = '', ...props }: PanelProps) {
  return <section {...props} className={`panel${className ? ` ${className}` : ''}`} />;
}

function PanelHeader({ children, className = 'panel-head', ...props }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div {...props} className={className}>
      {children}
    </div>
  );
}

function PanelTitle({ children, ...props }: ComponentPropsWithoutRef<'h3'> & { children: ReactNode }) {
  return <h3 {...props}>{children}</h3>;
}

function PanelDescription({ children, className = 'dlg-hint', ...props }: ComponentPropsWithoutRef<'p'>) {
  return (
    <p {...props} className={className}>
      {children}
    </p>
  );
}

export const Panel = Object.assign(PanelRoot, {
  Header: PanelHeader,
  Title: PanelTitle,
  Description: PanelDescription,
});

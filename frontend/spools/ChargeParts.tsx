import type { MouseEvent, ReactNode } from 'react';
import { useTooltip } from '../components/Tooltip';
import { openItem } from '../highlight';
import i18n from '../i18n';
import type { Usage } from './charges';
import { FilamentColor } from './FilamentInventory';
import { filamentName, type InventorySpool } from './SpoolDialog';

export type Spools = {
  rolls: InventorySpool[]; // archived ones too, for their names
  listed: (spool: number) => boolean; // whether the page has the spool to link to
};

// Points the item out on its page, unless it's being opened in another tab.
export function ItemLink({ to, children }: { to: string; children: ReactNode }) {
  function open(event: MouseEvent) {
    if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openItem(to);
  }
  return (
    <a href={to} onClick={open}>
      {children}
    </a>
  );
}

// A value that explains itself when pointed at.
export function Hint({ text, children, className }: { text: string; children?: ReactNode; className?: string }) {
  const { props, tooltip } = useTooltip(text);
  return (
    <>
      <span className={className} {...props}>
        {children}
      </span>
      {tooltip}
    </>
  );
}

export function SpoolName({ id, rolls, listed }: Spools & { id: Usage['spool'] }) {
  const filament = rolls.find((s) => s.id === id)?.filament;
  const number = i18n.t('Spool number', { id });
  const name = filament ? filamentName(filament) : number;
  return (
    <span className="charge-item">
      <span className="charge-roll">
        {filament && <FilamentColor filament={filament} />}
        {listed(id) ? <ItemLink to={`#spools/filaments/${id}`}>{name}</ItemLink> : name}
      </span>
      {filament && <small>{number}</small>}
    </span>
  );
}

import { FilamentDetails } from './FilamentDetails';
import { useState, type ReactNode } from 'react';
import { Button } from '../components/Button';
import i18n from '../i18n';
import { filamentName, type InventorySpool } from './SpoolDialog';

type Filament = InventorySpool['filament'];
export function FilamentColor({ filament }: { filament: Filament }) {
  const color = filament.color_hex?.replace(/^#/, '');
  return (
    <span
      aria-hidden="true"
      className="inventory-color"
      style={color && /^[a-f0-9]{6}([a-f0-9]{2})?$/i.test(color) ? { background: '#' + color } : undefined}
    />
  );
}
export function FilamentInventory({
  inventory,
  add,
  children,
  saved,
}: {
  inventory: InventorySpool[];
  saved?: (filament: Filament) => void; // without it the filaments are read-only
  add?: (filament: Filament) => void;
  children: (spool: InventorySpool) => ReactNode;
}) {
  const [open, setOpen] = useState<number>();
  const groups = new Map<number, InventorySpool[]>();
  for (const spool of inventory) {
    if (spool.archived) continue;
    const id = spool.filament.id;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id)!.push(spool);
  }
  return (
    <>
      {Array.from(groups, ([id, spools]) => {
        const filament = spools[0].filament;
        const total = spools.every((s) => s.remaining_weight != null)
          ? spools.reduce((sum, s) => sum + s.remaining_weight!, 0)
          : null;
        const title = (
          <>
            <FilamentColor filament={filament} />
            <strong>{filamentName(filament)}</strong>
            <span className="inventory-summary">
              {i18n.t('Spool count', { count: spools.length })} ·{' '}
              {total == null
                ? i18n.t('Unknown balance')
                : i18n.t('Available grams', { grams: total.toLocaleString(i18n.language) })}
            </span>
          </>
        );
        return (
          <section className="inventory-group" key={id}>
            {saved ? (
              <header>
                <button
                  type="button"
                  className="inventory-details filament-toggle"
                  aria-expanded={open === id}
                  aria-controls={open === id ? 'filament-' + id : undefined}
                  onClick={() => setOpen(open === id ? undefined : id)}
                >
                  {title}
                </button>
                <Button size="small" disabled={!add} aria-label={i18n.t('Add spool')} onClick={() => add?.(filament)}>
                  + <span>{i18n.t('Add spool')}</span>
                </Button>
              </header>
            ) : (
              <header>
                <div className="filament-toggle filament-title">{title}</div>
              </header>
            )}
            {saved && open === id && <FilamentDetails filament={filament} saved={saved} />}
            <ul className="spool-thread">
              {spools.map((s) => (
                <li key={s.id}>{children(s)}</li>
              ))}
            </ul>
          </section>
        );
      })}
    </>
  );
}

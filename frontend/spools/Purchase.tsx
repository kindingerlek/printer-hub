import { PersonSelect } from '../components/PersonSelect';
import { Person } from '../components/Avatar';
import { useState } from 'react';
import { Button } from '../components/Button';
import { api } from '../api';
import i18n from '../i18n';
import type { InventorySpool } from './SpoolDialog';

type Buyer = { id: string; username: string };
export function PurchaseBuyers({
  spool,
  buyers,
  saved,
}: {
  spool: InventorySpool;
  buyers: Buyer[];
  saved: (s: InventorySpool) => void;
}) {
  const [selected, setSelected] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const recorded = spool.buyers ?? [];
  return (
    <div className="purchase-buyers">
      <span>{i18n.t('Who bought it')}</span>
      <button
        className="purchase-names"
        type="button"
        aria-expanded={selected !== undefined}
        onClick={() => {
          setError('');
          setSelected(selected !== undefined ? undefined : recorded.length === 1 ? recorded[0].id : '');
        }}
        disabled={busy}
      >
        {recorded.length
          ? recorded.map((b) => (
              <Person key={b.id} id={b.id} name={buyers.find((user) => user.id === b.id)?.username ?? b.username} />
            ))
          : i18n.t('Not recorded')}
      </button>
      {selected !== undefined && (
        <fieldset disabled={busy} className="purchase-picker">
          <legend>{i18n.t('Select a buyer')}</legend>
          <PersonSelect aria-label={i18n.t('Buyer')} value={selected} onChange={(e) => setSelected(e.target.value)}>
            <option value="" disabled>
              {i18n.t('Select a buyer')}
            </option>
            {buyers.map((b) => (
              <option data-person-name={b.username} data-person-id={b.id} key={b.id} value={b.id}>
                {b.username}
              </option>
            ))}
          </PersonSelect>
          {error && <p role="alert">{error}</p>}
          <div className="dlg-actions">
            <Button size="small" onClick={() => setSelected(undefined)}>
              {i18n.t('Cancel')}
            </Button>
            <Button
              size="small"
              variant="primary"
              disabled={busy || !buyers.some((b) => b.id === selected)}
              onClick={async () => {
                setBusy(true);
                try {
                  saved(await api<InventorySpool>('/api/spoolman/spools/' + spool.id, 'PATCH', { buyerId: selected }));
                  setSelected(undefined);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {i18n.t('Save')}
            </Button>
          </div>
        </fieldset>
      )}
    </div>
  );
}

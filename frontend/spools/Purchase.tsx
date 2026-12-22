import { PersonPicker, type PersonOption } from '../components/PersonPicker';
import { Person } from '../components/Avatar';
import { useState } from 'react';
import { api } from '../api';
import i18n from '../i18n';
import type { InventorySpool } from './SpoolDialog';

export function PurchaseBuyers({
  spool,
  buyers,
  saved,
}: {
  spool: InventorySpool;
  buyers: PersonOption[];
  saved: (s: InventorySpool) => void;
}) {
  const [saving, setSaving] = useState<PersonOption>();
  const [error, setError] = useState('');
  const recorded = saving ? [saving] : (spool.buyers ?? []);
  async function save(buyer: PersonOption) {
    setSaving(buyer);
    setError('');
    try {
      saved(await api<InventorySpool>('/api/spoolman/spools/' + spool.id, 'PATCH', { buyerId: buyer.id }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(undefined);
    }
  }
  return (
    <div className="purchase-buyers">
      <span>{i18n.t('Who bought it')}</span>
      <PersonPicker
        label={i18n.t('Select a buyer')}
        people={buyers}
        value={recorded.length === 1 ? recorded[0].id : undefined}
        busy={!!saving}
        pick={save}
      >
        {recorded.length
          ? recorded.map((b) => (
              <Person key={b.id} id={b.id} name={buyers.find((user) => user.id === b.id)?.username ?? b.username} />
            ))
          : i18n.t('Not recorded')}
      </PersonPicker>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}

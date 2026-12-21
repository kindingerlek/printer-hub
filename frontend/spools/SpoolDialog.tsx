import { useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import i18n from '../i18n';
import type { User } from '../types';
import { formatMoney as money } from '../currency';

export function SpoolDialog({
  users,
  close,
  registered,
}: {
  users: User[];
  close: () => void;
  registered: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const owners = users
    .map(({ id }) => ({ id, paid: Math.round(Number(amounts[id] || 0) * 100) }))
    .filter((o) => o.paid > 0);
  const total = owners.reduce((sum, o) => sum + o.paid, 0);
  return (
    <Modal className="wide spool-dialog" titleId="spool-dialog-title" onClose={close} busy={busy}>
      <Modal.Body className="finance-dialog-content">
        <Modal.Header className="finance-dialog-head">
          <h3 id="spool-dialog-title">{i18n.t('Register spool')}</h3>
          <Button variant="ghost" size="small" aria-label={i18n.t('Close')} disabled={busy} onClick={close}>
            ✕
          </Button>
        </Modal.Header>
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            if (!owners.length) {
              setError(i18n.t('Enter at least one contribution'));
              return;
            }
            const data = new FormData(e.currentTarget);
            setBusy(true);
            setError('');
            try {
              await api('/api/spool-accounts', 'POST', {
                action: 'register',
                spool: Number(data.get('spool')),
                grams: Number(data.get('grams')),
                owners,
              });
              registered();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          <div className="spool-fields">
            <label>
              {i18n.t('Spoolman spool ID')}
              <input autoFocus required name="spool" type="number" min="1" />
            </label>
            <label>
              {i18n.t('Initial weight (g)')}
              <input required name="grams" type="number" min="0.001" step="0.001" max="100000" />
            </label>
          </div>
          <fieldset className="finance-members">
            <legend>{i18n.t('Owner contributions')}</legend>
            <p className="finance-caption">
              {i18n.t('Leave non-owners blank. Do not also record this purchase as a shared expense.')}
            </p>
            {users.map((u) => (
              <label key={u.id} className="spool-owner">
                <span>{u.username}</span>
                <input
                  name={'paid-' + u.id}
                  type="number"
                  min="0.01"
                  step="0.01"
                  placeholder="0,00"
                  value={amounts[u.id] ?? ''}
                  onChange={(e) => setAmounts({ ...amounts, [u.id]: e.target.value })}
                />
              </label>
            ))}
            <div className="finance-debt-row">
              <span>{i18n.t('Total')}</span>
              <strong aria-live="polite">{money(total)}</strong>
            </div>
          </fieldset>
          {error && <p role="alert">{error}</p>}
          <Modal.Actions>
            <Button disabled={busy} onClick={close}>
              {i18n.t('Cancel')}
            </Button>
            <Button type="submit" variant="primary" disabled={busy || !users.length}>
              {i18n.t('Register spool')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}

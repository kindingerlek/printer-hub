import { PersonSelect } from '../components/PersonSelect';
import i18n from '../i18n';
import { useState } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import type { User } from '../types';

type Action = 'payment' | 'reversal';
const descriptions: Record<Action, [string, string]> = {
  payment: ['Payment', 'Record a payment from a member.'],
  reversal: ['Reverse an entry', 'The original entry remains on record.'],
};

export function FinanceDialog({
  action,
  users,
  close,
  submit,
}: {
  action: Action;
  users: User[];
  close: () => void;
  submit: (action: Action, values: Record<string, unknown>) => Promise<boolean>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Modal full className="wide" titleId="finance-dialog-title" onClose={close} busy={busy}>
      <Modal.Body className="finance-dialog-content">
        <Modal.Header className="finance-dialog-head">
          <div>
            <h3 id="finance-dialog-title">{i18n.t(descriptions[action][0])}</h3>
            <p className="finance-caption">{i18n.t(descriptions[action][1])}</p>
          </div>
          <Button size="small" variant="ghost" disabled={busy} onClick={close} aria-label={i18n.t('Close')}>
            ✕
          </Button>
        </Modal.Header>
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const get = (key: string) => String(data.get(key) || '');
            const values =
              action === 'payment'
                ? {
                    userId: get('userId'),
                    recipientId: get('recipientId'),
                    kind: 'payment',
                    cents: Number(get('cents')),
                    description: get('description'),
                  }
                : {
                    userId: get('userId'),
                    kind: 'reversal',
                    originalId: get('originalId').trim(),
                    description: get('description'),
                  };
            setBusy(true);
            try {
              if (await submit(action, values)) close();
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            {action === 'payment' ? i18n.t('Paid by') : i18n.t('Member')}{' '}
            <PersonSelect name="userId" required>
              {users.map((u) => (
                <option data-person-name={u.username} data-person-id={u.id} value={u.id} key={u.id}>
                  {u.username}
                </option>
              ))}
            </PersonSelect>
          </label>
          {action === 'payment' ? (
            <>
              <label>
                {i18n.t('Paid to')}{' '}
                <PersonSelect name="recipientId" required>
                  {users.map((u) => (
                    <option data-person-name={u.username} data-person-id={u.id} value={u.id} key={u.id}>
                      {u.username}
                    </option>
                  ))}
                </PersonSelect>
              </label>
              <label>
                {i18n.t('Amount in cents')} <input name="cents" type="number" min="1" step="1" required />
              </label>
              <label>
                {i18n.t('Description')} <input name="description" maxLength={200} required />
              </label>
            </>
          ) : (
            <>
              <label>
                {i18n.t('Entry ID')} <input name="originalId" required />
              </label>
              <label>
                {i18n.t('Reason')} <input name="description" maxLength={200} required />
              </label>
              <p className="finance-caption">{i18n.t('Find the entry ID below its description in the statement.')}</p>
            </>
          )}
          <Modal.Actions className="dlg-actions finance-dialog-actions">
            <Button variant="primary" type="submit" disabled={busy}>
              {action === 'payment' ? i18n.t('Record payment') : i18n.t('Record reversal')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}

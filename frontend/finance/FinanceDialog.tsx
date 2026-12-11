import i18n from '../i18n';
import { useState } from 'react';
import { Modal } from '../components/Modal';
import { Button } from '../components/Button';
import type { User } from '../types';
import { money } from './types';

type Action = 'expense' | 'payment' | 'reversal';
declare global {
  interface Window {
    splitExpense: (total: number, members: { id: string; weight: string }[]) => { id: string; cents: number }[];
  }
}
const descriptions: Record<Action, [string, string]> = {
  expense: ['Shared expense', 'Split a cost between members.'],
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
  const [weights, setWeights] = useState<Record<string, string>>({}),
    [total, setTotal] = useState(''),
    [busy, setBusy] = useState(false);
  const members = Object.entries(weights)
    .filter(([, weight]) => weight.trim())
    .map(([id, weight]) => ({ id, weight: weight.trim().replace(',', '.') }));
  let shares = new Map<string, number>(),
    invalid = false;
  if (members.length && Number.isSafeInteger(Number(total)) && Number(total) > 0) {
    try {
      shares = new Map(window.splitExpense(Number(total), members).map((item) => [item.id, item.cents]));
    } catch {
      invalid = true;
    }
  }
  return (
    <Modal className="wide" titleId="finance-dialog-title" onClose={close} busy={busy}>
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
              action === 'expense'
                ? { description: get('description'), paidBy: get('paidBy'), totalCents: Number(total), members }
                : action === 'payment'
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
          {action === 'expense' ? (
            <>
              <label>
                {i18n.t('Description')} <input name="description" maxLength={200} required />
              </label>
              <label>
                {i18n.t('Paid by')}{' '}
                <select name="paidBy" required>
                  {users.map((u) => (
                    <option value={u.id} key={u.id}>
                      {u.username}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {i18n.t('Total in cents')}{' '}
                <input
                  name="cents"
                  type="number"
                  min="1"
                  step="1"
                  required
                  value={total}
                  onChange={(e) => setTotal(e.target.value)}
                />
              </label>
              <fieldset className="finance-members">
                <legend>{i18n.t('Member weights')}</legend>
                <p className="finance-caption">{i18n.t('Leave blank to exclude a member.')}</p>
                <div className="finance-weights-wrap">
                  <table className="table finance-weights">
                    <thead>
                      <tr>
                        <th>{i18n.t('Member name')}</th>
                        <th>{i18n.t('Weight')}</th>
                        <th className="num">{i18n.t('Computed value')}</th>
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((u) => (
                        <tr key={u.id}>
                          <td>{u.username}</td>
                          <td>
                            <input
                              inputMode="decimal"
                              placeholder="—"
                              aria-label={i18n.t('Weight for {{name}}', { name: u.username })}
                              value={weights[u.id] || ''}
                              onChange={(e) => setWeights({ ...weights, [u.id]: e.target.value })}
                            />
                          </td>
                          <td className="num finance-share">{shares.has(u.id) ? money(shares.get(u.id)!) : '—'}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <p className="finance-caption" id="finance-split-status" role="status">
                  {invalid && i18n.t('Enter positive weights with up to nine decimal places.')}
                </p>
              </fieldset>
            </>
          ) : (
            <>
              <label>
                {action === 'payment' ? i18n.t('Paid by') : i18n.t('Member')}{' '}
                <select name="userId" required>
                  {users.map((u) => (
                    <option value={u.id} key={u.id}>
                      {u.username}
                    </option>
                  ))}
                </select>
              </label>
              {action === 'payment' ? (
                <>
                  <label>
                    {i18n.t('Paid to')}{' '}
                    <select name="recipientId" required>
                      {users.map((u) => (
                        <option value={u.id} key={u.id}>
                          {u.username}
                        </option>
                      ))}
                    </select>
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
                  <p className="finance-caption">
                    {i18n.t('Find the entry ID below its description in the statement.')}
                  </p>
                </>
              )}
            </>
          )}
          <Modal.Actions className="finance-dialog-actions">
            <Button variant="primary" type="submit" disabled={busy}>
              {action === 'expense'
                ? i18n.t('Record expense')
                : action === 'payment'
                  ? i18n.t('Record payment')
                  : i18n.t('Record reversal')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}

import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { useCurrency } from '../currency';
import type { User } from '../types';
import { FinanceDialog } from './FinanceDialog';
import { Panel } from '../components/Panel';
import { ActivityTable, Pagination } from './StatementEntries';
import type { Debts, Entry, MemberStatement, MissingParty } from './types';
import { money, pageSize } from './types';

type Action = 'expense' | 'payment' | 'reversal';
const pending: Record<string, { fingerprint: string; id: string }> = {};
export function StatementPage() {
  useCurrency();
  const [user, setUser] = useState<User | null>(null),
    [users, setUsers] = useState<User[]>([]),
    [balance, setBalance] = useState<number | null>(null);
  const [debts, setDebts] = useState<Debts | null>(null),
    [missing, setMissing] = useState<MissingParty[]>([]),
    [entries, setEntries] = useState<Entry[]>([]);
  const [offset, setOffset] = useState(0),
    [reviewOffset, setReviewOffset] = useState(0),
    [member, setMember] = useState(''),
    [review, setReview] = useState<MemberStatement | null>(null);
  const [action, setAction] = useState<Action | null>(null),
    [revision, setRevision] = useState(0),
    [message, setMessage] = useState('');
  const reload = () => setRevision((value) => value + 1);
  useEffect(() => {
    let active = true;
    api<{ user: User }>('/api/auth/me')
      .then(({ user: current }) => {
        if (!active) return;
        setUser(current);
        if (current.role === 'admin')
          void api<User[]>('/api/users')
            .then((list) => {
              if (active) {
                setUsers(list);
                setMember((old) => old || list[0]?.id || '');
              }
            })
            .catch((error: Error) => {
              if (active) setMessage(error.message);
            });
      })
      .catch((error: Error) => {
        if (active) setMessage(error.message);
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    let active = true;
    Promise.all([api<{ cents: number }>('/api/balance'), api<Debts>('/api/debts')])
      .then(([b, d]) => {
        if (active) {
          setBalance(b.cents);
          setDebts(d);
        }
      })
      .catch((error: Error) => {
        if (active) setMessage(error.message);
      });
    if (user?.role === 'admin')
      void api<MissingParty[]>('/api/debt-parties')
        .then((result) => {
          if (active) setMissing(result);
        })
        .catch((error: Error) => {
          if (active) setMessage(error.message);
        });
    return () => {
      active = false;
    };
  }, [revision, user]);
  useEffect(() => {
    let active = true;
    api<Entry[]>(`/api/statement?offset=${offset}&limit=${pageSize + 1}`)
      .then((result) => {
        if (active) setEntries(result);
      })
      .catch((error: Error) => {
        if (active) setMessage(error.message);
      });
    return () => {
      active = false;
    };
  }, [offset, revision]);
  useEffect(() => {
    if (!member || user?.role !== 'admin') return;
    let active = true;
    api<MemberStatement>(
      `/api/member-statement/${encodeURIComponent(member)}?offset=${reviewOffset}&limit=${pageSize + 1}`
    )
      .then((result) => {
        if (active) setReview(result);
      })
      .catch((error: Error) => {
        if (active) setMessage(error.message);
      });
    return () => {
      active = false;
    };
  }, [member, reviewOffset, revision, user]);
  async function submit(kind: Action, values: Record<string, unknown>) {
    const fingerprint = JSON.stringify(values);
    if (!pending[kind] || pending[kind].fingerprint !== fingerprint)
      pending[kind] = { fingerprint, id: crypto.randomUUID() };
    try {
      await api(kind === 'expense' ? '/api/expenses' : '/api/financial-entries', 'POST', {
        ...values,
        requestId: pending[kind].id,
      });
      delete pending[kind];
      setOffset(0);
      setReviewOffset(0);
      setMessage(i18n.t('Entry recorded'));
      reload();
      return true;
    } catch (error) {
      setMessage((error as Error).message);
      return false;
    }
  }
  return (
    <>
      <header className="finance-heading">
        <div>
          <h2 className="page-h">{i18n.t('Statement')}</h2>
          <p>{i18n.t('Track shared costs, payments and account activity.')}</p>
        </div>
        {user?.role === 'admin' && (
          <details className="finance-add">
            <summary className="btn primary" aria-label={i18n.t('Add financial entry')}>
              + <span>{i18n.t('Add entry')}</span>
            </summary>
            <div className="finance-add-menu">
              {(['expense', 'payment', 'reversal'] as const).map((kind) => (
                <button
                  type="button"
                  key={kind}
                  onClick={(e) => {
                    (e.currentTarget.closest('details') as HTMLDetailsElement).open = false;
                    setAction(kind);
                  }}
                >
                  {kind === 'expense'
                    ? i18n.t('Shared expense')
                    : kind === 'payment'
                      ? i18n.t('Payment')
                      : i18n.t('Reverse an entry')}
                </button>
              ))}
            </div>
          </details>
        )}
      </header>
      {message && (
        <p role="status" className="finance-caption">
          {message}
        </p>
      )}
      <div className="finance-overview">
        <Panel className="finance-balance-card">
          <Panel.Title>{i18n.t('Your balance')}</Panel.Title>
          <p className="finance-balance">{balance === null ? '—' : money(balance)}</p>
          <p className="finance-caption">{i18n.t('A positive balance is owed; a negative balance is a credit.')}</p>
        </Panel>
        <Panel className="finance-debts">
          <Panel.Header className="finance-card-head">
            <div>
              <Panel.Title>{i18n.t('Between members')}</Panel.Title>
              <p>{i18n.t('Suggested transfers after offsetting balances.')}</p>
            </div>
          </Panel.Header>
          <div aria-live="polite">
            {debts && !debts.transfers.length && <p className="finance-caption">{i18n.t('No transfers to show.')}</p>}
            {debts?.transfers.map((d) => (
              <div className="finance-debt-row" key={`${d.from}:${d.to}`}>
                <span>
                  {d.fromName} → {d.toName}
                </span>
                <strong>{money(d.cents)}</strong>
              </div>
            ))}
          </div>
          {debts && (debts.missingExpenses > 0 || debts.missingPayments > 0) && (
            <p className="finance-caption" id="finance-debts-missing">
              {debts.missingExpenses} {i18n.t('expense(s) without a payer and')} {debts.missingPayments}{' '}
              {i18n.t('payment(s) without a recipient are excluded.')}
            </p>
          )}
        </Panel>
      </div>
      <Panel className="finance-statement">
        <Panel.Header className="finance-card-head">
          <div>
            <Panel.Title>{i18n.t('Account activity')}</Panel.Title>
            <p>{i18n.t('Your expenses, payments and reversals')}</p>
          </div>
        </Panel.Header>
        <ActivityTable entries={entries.slice(0, pageSize)} />
        <Pagination
          label={i18n.t('Account activity pages')}
          offset={offset}
          hasNext={entries.length > pageSize}
          onChange={setOffset}
        />
      </Panel>
      {user?.role === 'admin' && (
        <div className="finance-admin">
          {action && (
            <FinanceDialog key={action} action={action} users={users} close={() => setAction(null)} submit={submit} />
          )}
          {!!missing.length && (
            <Panel className="finance-review-card">
              <div className="finance-card-head">
                <div>
                  <h3>{i18n.t('Identify missing members')}</h3>
                  <p>{i18n.t('These records are excluded from member transfers until identified.')}</p>
                </div>
              </div>
              {missing.map((entry) => (
                <form
                  key={`${entry.kind}:${entry.id}`}
                  className="finance-party-row"
                  onSubmit={async (event) => {
                    event.preventDefault();
                    const form = event.currentTarget;
                    const memberId = String(new FormData(form).get('memberId') || '');
                    try {
                      await api('/api/debt-parties', 'POST', { kind: entry.kind, id: entry.id, memberId });
                      setMessage(i18n.t('Member identified'));
                      reload();
                    } catch (error) {
                      setMessage((error as Error).message);
                    }
                  }}
                >
                  <label>
                    {entry.description} · {money(entry.cents)} ·{' '}
                    {entry.kind === 'expense' ? i18n.t('Paid by') : 'Paid to'}
                    <select name="memberId" required defaultValue="">
                      <option value="">{i18n.t('Select a member')}</option>
                      {users
                        .filter((u) => entry.kind !== 'payment' || u.id !== entry.payerId)
                        .map((u) => (
                          <option value={u.id} key={u.id}>
                            {u.username}
                          </option>
                        ))}
                    </select>
                  </label>
                  <button type="submit" className="btn small">
                    {i18n.t('Save')}
                  </button>
                </form>
              ))}
            </Panel>
          )}
          <Panel className="finance-review-card">
            <div className="finance-card-head">
              <div>
                <h3>{i18n.t('Member statement')}</h3>
                <p>{i18n.t('Review an individual balance and its entries.')}</p>
              </div>
              <label className="finance-review-select">
                {i18n.t('Member')}{' '}
                <select
                  value={member}
                  onChange={(e) => {
                    setMember(e.target.value);
                    setReviewOffset(0);
                    setReview(null);
                  }}
                >
                  {users.map((u) => (
                    <option value={u.id} key={u.id}>
                      {u.username}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <div aria-live="polite">
              {review && (
                <>
                  <p className="finance-review-balance">
                    {i18n.t('Balance:')} {money(review.balance)}
                  </p>
                  {!review.entries.length && (
                    <p className="finance-caption">{i18n.t('No entries for this member yet.')}</p>
                  )}
                  {review.entries.slice(0, pageSize).map((entry) => (
                    <div className="finance-review-row" key={entry.id}>
                      <div>
                        <span>{entry.description}</span>
                        <small className="finance-entry-id">{entry.id}</small>
                      </div>
                      <strong>{money(entry.cents)}</strong>
                    </div>
                  ))}
                </>
              )}
            </div>
            <Pagination
              label={i18n.t('Member statement pages')}
              offset={reviewOffset}
              hasNext={(review?.entries.length || 0) > pageSize}
              onChange={setReviewOffset}
            />
          </Panel>
        </div>
      )}
    </>
  );
}

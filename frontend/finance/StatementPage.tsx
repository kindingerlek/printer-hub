import { PersonSelect } from '../components/PersonSelect';
import { Person } from '../components/Avatar';
import { StatementAmount } from './StatementAmount';
import { ExpenseDialog } from './ExpenseDialog';
import { SectionTabs } from '../components/SettingsTabs';
import { AssetTransfers } from './AssetTransfers';
import { PrinterAssets } from './PrinterAssets';
import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { can } from '../permissions';
import { useCurrency } from '../currency';
import type { User } from '../types';
import { FinanceDialog } from './FinanceDialog';
import { Panel } from '../components/Panel';
import { Ledger } from './Ledger';
import type { Debts, MissingParty } from './types';
import { money } from './types';

const sections = [
  ['detail', 'My statement'],
  ['general', 'General statement'],
  ['assets', 'Printer assets'],
  ['transfers', 'Ownership transfers'],
] as const;
type Section = (typeof sections)[number][0];
const isSection = (value: string): value is Section => sections.some(([id]) => id === value);
const sectionFromHash = (): Section => {
  const section = (typeof location === 'undefined' ? '' : location.hash.slice(1).split('/')[1]) || '';
  return isSection(section) ? section : 'detail';
};
type Action = 'expense' | 'payment' | 'reversal';
const pending: Record<string, { fingerprint: string; id: string }> = {};
export function StatementPage() {
  useCurrency();
  const [tab, setTab] = useState<Section>(sectionFromHash);
  const [user, setUser] = useState<User | null>(null),
    [users, setUsers] = useState<User[]>([]),
    [balance, setBalance] = useState<number | null>(null);
  const [debts, setDebts] = useState<Debts | null>(null),
    [missing, setMissing] = useState<MissingParty[]>([]);
  const [action, setAction] = useState<Action | null>(null),
    [revision, setRevision] = useState(0),
    [message, setMessage] = useState('');
  const reload = () => setRevision((value) => value + 1);
  useEffect(() => {
    const route = () => setTab(sectionFromHash());
    window.addEventListener('hashchange', route);
    return () => window.removeEventListener('hashchange', route);
  }, []);
  useEffect(() => {
    let active = true;
    api<{ user: User }>('/api/auth/me')
      .then(({ user: current }) => {
        if (!active) return;
        setUser(current);
        if (can(current, 'costs:view', 'all'))
          void api<User[]>('/api/members')
            .then((list) => {
              if (active) {
                setUsers(list);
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
    if (user && tab === 'general' && !can(user, 'costs:view', 'all')) {
      setTab('detail');
      if (typeof history !== 'undefined') history.replaceState(null, '', '#statement/detail');
    }
  }, [tab, user]);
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
    if (can(user, 'costs:payments'))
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
  const partners = users.filter((u) => u.partner);
  const canExpense = can(user, 'costs:expenses'),
    canPay = can(user, 'costs:payments'),
    canAssets = can(user, 'costs:assets'),
    seesAll = can(user, 'costs:view', 'all');
  async function submit(kind: 'payment' | 'reversal', values: Record<string, unknown>) {
    const fingerprint = JSON.stringify(values);
    if (!pending[kind] || pending[kind].fingerprint !== fingerprint)
      pending[kind] = { fingerprint, id: crypto.randomUUID() };
    try {
      await api('/api/financial-entries', 'POST', {
        ...values,
        requestId: pending[kind].id,
      });
      delete pending[kind];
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
        {(canExpense || canPay) && (
          <details className="finance-add">
            <summary className="btn primary" aria-label={i18n.t('Add financial entry')}>
              + <span>{i18n.t('Add entry')}</span>
            </summary>
            <div className="finance-add-menu">
              {(['expense', 'payment', 'reversal'] as const)
                .filter((k) => (k === 'expense' ? canExpense : canPay))
                .map((kind) => (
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
      <SectionTabs
        current={tab}
        tabs={sections.filter(([id]) => id !== 'general' || seesAll)}
        label="Statement sections"
        hrefFor={(id) => `#statement/${id}`}
      />
      {canExpense && action === 'expense' && (
        <ExpenseDialog
          close={() => setAction(null)}
          registered={() => {
            setAction(null);
            setMessage(i18n.t('Entry recorded'));
            reload();
          }}
        />
      )}
      {canPay && action && action !== 'expense' && (
        <FinanceDialog
          key={action}
          action={action}
          users={action === 'payment' ? partners : users}
          close={() => setAction(null)}
          submit={submit}
        />
      )}
      {tab === 'transfers' ? (
        user && (
          <AssetTransfers admin={canAssets} canPay={canPay} users={partners} revision={revision} reload={reload} />
        )
      ) : tab === 'assets' ? (
        user && (
          <PrinterAssets
            canExpense={canExpense}
            admin={canAssets}
            users={partners}
            revision={revision}
            reload={reload}
          />
        )
      ) : tab === 'general' ? (
        seesAll && <Ledger general partners={partners} revision={revision} />
      ) : (
        <>
          <div className="finance-section-title">
            <h3>{i18n.t('Global settlement')}</h3>
          </div>
          <div className="finance-overview">
            <Panel className="finance-balance-card">
              <Panel.Title>{i18n.t('Net settlement balance')}</Panel.Title>
              <p className="finance-balance">
                {!debts || !user ? (
                  '—'
                ) : (
                  <StatementAmount
                    debtCents={debts.transfers.reduce(
                      (total, d) => total + (d.from === user.id ? d.cents : d.to === user.id ? -d.cents : 0),
                      0
                    )}
                  />
                )}
              </p>
              <p className="finance-caption">
                {i18n.t('Negative means you owe money. Positive means you are owed money.')}
              </p>
            </Panel>
            <Panel className="finance-debts">
              <Panel.Header className="finance-card-head">
                <div>
                  <Panel.Title>{i18n.t('Between members')}</Panel.Title>
                  <p>{i18n.t('Suggested transfers after offsetting balances.')}</p>
                </div>
              </Panel.Header>
              <div aria-live="polite">
                {debts && !debts.transfers.length && (
                  <p className="finance-caption">{i18n.t('No transfers to show.')}</p>
                )}
                {debts?.transfers.map((d) => (
                  <div className="finance-debt-row" key={`${d.from}:${d.to}`}>
                    <span>
                      <Person name={d.fromName} id={d.from} /> → <Person name={d.toName} id={d.to} />
                    </span>
                    <strong>
                      {d.from === user?.id || d.to === user?.id ? (
                        <StatementAmount debtCents={d.from === user?.id ? d.cents : -d.cents} />
                      ) : (
                        money(d.cents)
                      )}
                    </strong>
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
          <Ledger balance={balance} revision={revision} />
          {canPay && !!missing.length && (
            <div className="finance-admin">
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
                      {entry.kind === 'expense' ? i18n.t('Paid by') : i18n.t('Paid to')}
                      <PersonSelect name="memberId" required defaultValue="">
                        <option value="">{i18n.t('Select a member')}</option>
                        {partners
                          .filter((u) => entry.kind !== 'payment' || u.id !== entry.payerId)
                          .map((u) => (
                            <option data-person-name={u.username} data-person-id={u.id} value={u.id} key={u.id}>
                              {u.username}
                            </option>
                          ))}
                      </PersonSelect>
                    </label>
                    <button type="submit" className="btn small">
                      {i18n.t('Save')}
                    </button>
                  </form>
                ))}
              </Panel>
            </div>
          )}
        </>
      )}
    </>
  );
}

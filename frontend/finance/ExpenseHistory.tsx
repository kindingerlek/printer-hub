import { Person } from '../components/Avatar';
import { StatementAmount } from './StatementAmount';
import { useEffect, useState } from 'react';
import { api } from '../api';
import i18n from '../i18n';
import { money } from './types';
import { Panel } from '../components/Panel';
import { ActivityTable } from './StatementEntries';
import type { Entry } from './types';

type Share = { id: string; username: string; weight: string; cents: number; reversed: number };
export type RecordItem = {
  expense: string;
  category: string;
  label: string;
  kind: string;
  description: string;
  criterion: string;
  reason: string;
  created: number;
  actorId?: string;
  payerId?: string;
  actor: string;
  payer: string | null;
  total: number;
  suggested: Share[];
  applied: Share[];
};
export function ExpenseHistory({ revision, spools = false }: { revision: number; spools?: boolean }) {
  const [items, setItems] = useState<RecordItem[]>();
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<RecordItem[]>('/api/expense-history')
      .then((list) => {
        if (active) {
          setItems(list.filter((r) => !spools || r.kind === 'spool'));
          setError('');
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [revision, spools]);
  if (error) return <p role="alert">{error}</p>;
  if (!items) return <p role="status">{i18n.t('Loading…')}</p>;
  if (!items.length) return <p className="finance-caption">{i18n.t('No spool expenses recorded yet.')}</p>;
  return (
    <Panel>
      <Panel.Title>{i18n.t('Shared expense history')}</Panel.Title>
      <ActivityTable
        entries={items.map((r): Entry => ({
          id: 'expense:' + r.expense,
          kind: r.kind,
          description: [r.category, r.label, r.description].filter(Boolean).join(' · '),
          cents: r.applied.reduce((sum, share) => sum + share.cents, 0),
          createdAt: r.created,
          detail: r,
        }))}
      />
    </Panel>
  );
}

export function ExpenseDetails({ item: r }: { item: RecordItem }) {
  return (
    <div className="finance-receipt">
      <strong>
        {[r.category, r.label, r.description].filter(Boolean).join(' · ')} · <StatementAmount debtCents={r.total} />
      </strong>
      <p>
        {i18n.t('Paid by')} {r.payer || '—'} · {i18n.t('Recorded by')} {r.actor} ·{' '}
        {new Date(r.created).toLocaleString(i18n.language)}
      </p>
      {r.kind === 'spool' && (
        <p>{i18n.t(r.criterion === 'remaining' ? 'Remaining grams' : 'Current ownership before consumption')}</p>
      )}
      {!!r.suggested.length && (
        <p>
          {i18n.t('Suggested weights')} ·{' '}
          {r.suggested.map((s, i) => (
            <span key={s.id}>
              {i > 0 && ', '}
              {s.username} × {s.weight}
            </span>
          ))}
        </p>
      )}
      {r.reason && (
        <p>
          {i18n.t('Reason')} · {r.reason}
        </p>
      )}
      {r.applied.map((s) => (
        <div className="finance-debt-row" key={s.id}>
          <span>
            <Person name={s.username} id={s.id} /> × {s.weight}
          </span>
          {s.reversed ? (
            <del>
              <StatementAmount debtCents={s.cents} />
            </del>
          ) : (
            <strong>
              <StatementAmount debtCents={s.cents} />
            </strong>
          )}
        </div>
      ))}
      <small className="finance-entry-id">expense:{r.expense}</small>
    </div>
  );
}

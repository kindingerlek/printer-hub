import { Person } from '../components/Avatar';
import { StatementAmount } from './StatementAmount';
import { useState, useEffect } from 'react';
import { api } from '../api';
import i18n from '../i18n';
import { Panel } from '../components/Panel';
import type { User } from '../types';
import { money, pageSize, type Entry } from './types';
import { ActivityTable, Pagination } from './StatementEntries';

type Statistics = {
  prints: number;
  completed: number;
  seconds: number;
  mg: number;
  cents: number;
  missingTime: number;
};
type Page = {
  entries: Entry[];
  balances?: { userId: string; username: string; count: number; cents: number }[];
  stats?: Statistics;
  options?: Record<string, string[]>;
};

function PrintSummary({ stats: s }: { stats: Statistics }) {
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 3 });
  const metrics = [
    ['Total prints', s.prints],
    ['Completed prints', s.completed],
    ['Printing time', Math.floor(s.seconds / 3600) + ' h ' + Math.floor((s.seconds % 3600) / 60) + ' min'],
    ['Material used', number.format(s.mg / 1000) + ' g'],
    ['Material cost', money(s.cents)],
  ] as const;
  return (
    <Panel>
      <Panel.Title>{i18n.t('Print summary')}</Panel.Title>
      <dl className="finance-metrics">
        {metrics.map(([key, value]) => (
          <div key={key}>
            <dt>{i18n.t(key)}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className="finance-caption">
        {i18n.t('Includes reconciled prints, even incomplete ones.')}{' '}
        {s.missingTime > 0 && (
          <>
            {i18n.t('Missing duration')} · {s.missingTime}
          </>
        )}
      </p>
    </Panel>
  );
}

export function Ledger({
  general = false,
  partners = [],
  revision,
  balance,
}: {
  general?: boolean;
  partners?: User[];
  revision: number;
  balance?: number | null;
}) {
  // #statement/general/ID opens the statement of one partner.
  const [selected, setSelected] = useState<string[]>(() => {
    const id = general && typeof location !== 'undefined' && location.hash.split('/')[2];
    return id ? [decodeURIComponent(id)] : [];
  });
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState('createdAt');
  const [direction, setDirection] = useState<'asc' | 'desc'>('desc');
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [data, setData] = useState<Page | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const query = new URLSearchParams({ offset: String(offset), sort, direction, options: '1' });
    if (general) {
      query.set('scope', 'general');
      for (const id of selected) query.append('partner', id);
    }
    if (filters.kind) for (const value of (filters.kind || '').split('|').filter(Boolean)) query.append('kind', value);
    setError('');
    api<Page>('/api/statement-page?' + query)
      .then((page) => {
        if (active) setData(page);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [general, selected, offset, revision, sort, direction, filters]);
  function orderBy(column: string) {
    setDirection(sort === column && direction === 'asc' ? 'desc' : 'asc');
    setSort(column);
  }
  function filterColumn(column: string, value: string) {
    setFilters((current) => ({ ...current, [column]: value }));
    setOffset(0);
  }
  function filter(ids: string[]) {
    setSelected(ids);
    setOffset(0);
  }
  const title = i18n.t(general ? 'General statement' : 'Account activity');
  return (
    <>
      <Panel className="finance-statement">
        <Panel.Header className="finance-card-head">
          <div>
            <Panel.Title>{title}</Panel.Title>
            <p>
              {i18n.t(
                general ? 'Select one or more partners to filter entries.' : 'Your expenses, payments and reversals'
              )}
            </p>
          </div>
          {!general && (
            <div className="finance-summary">
              <span>{i18n.t('Your balance')}</span>
              <strong>{balance == null ? '—' : <StatementAmount debtCents={balance} />}</strong>
            </div>
          )}
        </Panel.Header>
        {general && (
          <div className="finance-filters" role="group" aria-label={i18n.t('Partner')}>
            <button type="button" aria-pressed={!selected.length} onClick={() => filter([])}>
              {i18n.t('All')}
            </button>
            {partners.map((p) => (
              <button
                type="button"
                key={p.id}
                aria-pressed={selected.includes(p.id)}
                onClick={() =>
                  filter(selected.includes(p.id) ? selected.filter((id) => id !== p.id) : [...selected, p.id])
                }
              >
                <Person name={p.username} id={p.id} />
              </button>
            ))}
          </div>
        )}
        {error ? (
          <p role="alert">{error}</p>
        ) : !data ? (
          <p role="status">{i18n.t('Loading…')}</p>
        ) : (
          <>
            {!!data.balances?.length && (
              <dl className="finance-metrics">
                {data.balances.map((b) => (
                  <div key={b.userId}>
                    <dt>
                      <Person name={b.username} id={b.userId} />
                      <span>
                        {b.count} {i18n.t('entries')}
                      </span>
                    </dt>
                    <dd>
                      <StatementAmount debtCents={b.cents} />
                    </dd>
                  </div>
                ))}
              </dl>
            )}
            <ActivityTable
              entries={data.entries.slice(0, pageSize)}
              general={general}
              sort={sort}
              direction={direction}
              onSort={orderBy}
              filters={filters}
              options={data.options}
              onFilter={filterColumn}
            />
            <Pagination offset={offset} hasNext={data.entries.length > pageSize} onChange={setOffset} label={title} />
          </>
        )}
      </Panel>
      {data?.stats && <PrintSummary stats={data.stats} />}
    </>
  );
}

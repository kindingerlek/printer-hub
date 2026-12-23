import type { ReactNode } from 'react';
import { Person } from '../components/Avatar';
import { Button } from '../components/Button';
import { Panel } from '../components/Panel';
import { Select } from '../components/Select';
import { formatMoney as money } from '../currency';
import { Pagination } from '../finance/StatementEntries';
import { pageSize } from '../finance/types';
import i18n from '../i18n';
import { may } from '../permissions';
import { Hint, ItemLink, SpoolName, type Spools } from './ChargeParts';
import { columns, grams, numeric, type Charge, type ChargeView, type Column } from './charges';

// What shares a column, one per line.
const headings: Column[][] = [['date'], ['spool'], ['print'], ['consumer', 'owner'], ['grams'], ['cost', 'charge']];
// One of the two values in a column, saying which one it is.
function PairLine({ label, hint, children }: { label: string; hint: string; children: ReactNode }) {
  return (
    <span data-label={label}>
      <Hint className="charge-value" text={`${label}: ${hint}`}>
        {children}
      </Hint>
    </span>
  );
}

export function SpoolCharges({
  found,
  view,
  change,
  ...spools
}: Spools & { found: Charge[]; view: ChargeView; change: (next: Partial<ChargeView>) => void }) {
  const sortBy = (sort: Column) =>
    change({ sort, desc: view.sort === sort ? !view.desc : sort === 'date' || numeric.includes(sort) });
  const start = Math.min(view.offset, Math.max(0, Math.ceil(found.length / pageSize) - 1) * pageSize);
  const sum = (value: (r: Charge) => number) => found.reduce((total, r) => total + value(r), 0);
  const label = Object.fromEntries(columns.map(([id, name]) => [id, i18n.t(name)])) as Record<Column, string>;
  return (
    <Panel>
      <Panel.Header>
        <Panel.Title>{i18n.t('Original charges by owner')}</Panel.Title>
      </Panel.Header>
      {/* Narrow screens have no column headings to sort by. */}
      <span className="lib-sort charges-sort">
        <Select
          label={i18n.t('Sort by')}
          options={columns.map(([id]) => ({ id, text: label[id] }))}
          value={view.sort}
          pick={sortBy}
        />
        <Button
          className="icon"
          title={i18n.t(view.desc ? 'Descending' : 'Ascending')}
          aria-label={i18n.t(view.desc ? 'Descending, reverse the order' : 'Ascending, reverse the order')}
          onClick={() => sortBy(view.sort)}
        >
          {view.desc ? '↓' : '↑'}
        </Button>
      </span>
      <div className="table-wrap">
        <table className="table finance-table charges-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              {headings.map((ids) => {
                const sorted = ids.includes(view.sort);
                return (
                  <th
                    key={ids[0]}
                    role="columnheader"
                    className={numeric.includes(ids[0]) ? 'num' : undefined}
                    aria-sort={sorted ? (view.desc ? 'descending' : 'ascending') : undefined}
                  >
                    {ids.map((id, line) => (
                      <span key={id} className="finance-th-tools">
                        <button
                          type="button"
                          aria-pressed={ids.length > 1 ? view.sort === id : undefined}
                          data-sort={view.sort === id ? (view.desc ? 'desc' : 'asc') : undefined}
                          onClick={() => sortBy(id)}
                        >
                          {label[id]}
                        </button>
                        {line < ids.length - 1 && <span aria-hidden="true">/</span>}
                      </span>
                    ))}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {found.slice(start, start + pageSize).map((r) => {
              return (
                <tr role="row" key={JSON.stringify([r.job, r.spool, r.owner])}>
                  <td role="cell" data-label={label.date}>
                    {new Date(r.created).toLocaleString(i18n.language, { dateStyle: 'short', timeStyle: 'short' })}
                  </td>
                  <td role="cell" data-label={label.spool}>
                    <SpoolName id={r.spool} {...spools} />
                  </td>
                  <td role="cell" data-label={label.print}>
                    <span className="charge-item">
                      <span title={r.print?.file}>
                        {r.print?.listed ? (
                          <ItemLink to={`#jobs/print/${encodeURIComponent(r.job)}`}>{r.title}</ItemLink>
                        ) : (
                          r.title
                        )}
                      </span>
                      <small>
                        {r.print?.printer}
                        {r.request && may('requests:view', r.print?.own ? 'own' : 'all') && (
                          <>
                            {r.print?.printer && ' · '}
                            <ItemLink to={`#request/${encodeURIComponent(r.request)}`}>
                              {i18n.t('Request')} v{r.version}
                            </ItemLink>
                          </>
                        )}
                      </small>
                    </span>
                  </td>
                  <td role="cell" className="charge-pair">
                    <PairLine label={label.consumer} hint={i18n.t('Who the print was for')}>
                      <Person name={r.consumerName} id={r.consumer} />
                    </PairLine>
                    <PairLine label={label.owner} hint={i18n.t('Whose filament was used')}>
                      <Person name={r.ownerName} id={r.owner} />
                    </PairLine>
                  </td>
                  <td role="cell" className="num" data-label={label.grams}>
                    {grams(r.mg)}
                  </td>
                  <td role="cell" className="charge-pair num">
                    <PairLine
                      label={label.cost}
                      hint={r.free ? i18n.t('The material was not charged') : i18n.t('Value of the filament used')}
                    >
                      {r.free ? i18n.t('No charge') : money(r.cents)}
                    </PairLine>
                    <PairLine
                      label={label.charge}
                      hint={
                        r.free
                          ? i18n.t('The material was not charged')
                          : i18n.t(
                              r.owner === r.consumer
                                ? 'Nothing: the filament was their own'
                                : 'What the consumer owes the reserve owner'
                            )
                      }
                    >
                      {r.free ? i18n.t('No charge') : money(r.charge)}
                    </PairLine>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {found.length > 1 && (
            <tfoot role="rowgroup">
              <tr role="row">
                <th role="rowheader" colSpan={4}>
                  {i18n.t('Total')}
                </th>
                <td role="cell" className="num" data-label={label.grams}>
                  {grams(sum((r) => r.mg))}
                </td>
                <td role="cell" className="charge-pair num">
                  <PairLine label={label.cost} hint={i18n.t('Value of the filament used')}>
                    {money(sum((r) => r.cents))}
                  </PairLine>
                  <PairLine label={label.charge} hint={i18n.t('What consumers owe reserve owners')}>
                    {money(sum((r) => r.charge))}
                  </PairLine>
                </td>
              </tr>
            </tfoot>
          )}
        </table>
        {!found.length && <p className="table-empty">{i18n.t('No charges match these filters.')}</p>}
      </div>
      {found.length > pageSize && (
        <Pagination
          label={i18n.t('Charge pages')}
          offset={start}
          hasNext={start + pageSize < found.length}
          onChange={(offset) => change({ offset })}
        />
      )}
    </Panel>
  );
}

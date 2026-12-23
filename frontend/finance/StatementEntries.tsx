import { Person } from '../components/Avatar';
import { StatementAmount } from './StatementAmount';
import { Fragment, useState, useRef, useId, useLayoutEffect } from 'react';
import { createPortal } from 'react-dom';
import { TransferDetails } from './AssetTransfers';
import { ExpenseDetails } from './ExpenseHistory';
import i18n from '../i18n';
import type { Entry } from './types';
import { pageSize } from './types';
import { categoryName, expenseText } from './labels';
import { Button } from '../components/Button';

export function Pagination({
  offset,
  hasNext,
  onChange,
  label,
}: {
  offset: number;
  hasNext: boolean;
  onChange: (offset: number) => void;
  label: string;
}) {
  return (
    <nav className="finance-pagination" aria-label={label}>
      <Button size="small" disabled={!offset} onClick={() => onChange(Math.max(0, offset - pageSize))}>
        {i18n.t('Previous')}
      </Button>
      <span aria-live="polite">
        {i18n.t('Page')} {Math.floor(offset / pageSize) + 1}
      </span>
      <Button size="small" disabled={!hasNext} onClick={() => onChange(offset + pageSize)}>
        {i18n.t('Next')}
      </Button>
    </nav>
  );
}

// Expenses come with their parts, so they can be shown in the person's language.
const entryText = (row: Entry) =>
  row.detail && !('type' in row.detail) && row.detail.expense ? expenseText(row.detail) : row.description;

function sourceLabel(kind: string) {
  return (
    (
      {
        advance: i18n.t('Paid for others'),
        transfer: i18n.t('Asset purchase'),
        maintenance: i18n.t('Maintenance'),
        part: i18n.t('Replacement part'),
        filament: i18n.t('Filament'),
        expense: i18n.t('Shared expense'),
        payment: i18n.t('Payment'),
        reversal: i18n.t('Reversal'),
      } as Record<string, string>
    )[kind] || categoryName(kind)
  );
}

function SourceFilter({
  values,
  selected,
  change,
}: {
  values: string[];
  selected: string[];
  change: (values: string[]) => void;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    if (!open) return;
    const menu = panel.current!;
    function position() {
      const button = trigger.current!.getBoundingClientRect();
      const gap = 6;
      const margin = 8;
      const natural = menu.scrollHeight;
      const spaceBelow = window.innerHeight - button.bottom - gap - margin;
      const spaceAbove = button.top - gap - margin;
      const below = spaceBelow >= natural || spaceBelow >= spaceAbove;
      menu.style.maxHeight = Math.min(natural, 300, Math.max(60, below ? spaceBelow : spaceAbove)) + 'px';
      menu.style.top = (below ? button.bottom + gap : button.top - gap - menu.offsetHeight) + 'px';
      menu.style.left = Math.max(margin, Math.min(button.left, window.innerWidth - menu.offsetWidth - margin)) + 'px';
    }
    position();
    window.addEventListener('resize', position);
    window.addEventListener('scroll', position, true);
    const observer = new ResizeObserver(position);
    observer.observe(menu);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', position);
      window.removeEventListener('scroll', position, true);
    };
  }, [open]);
  const label = i18n.t('Filter by source');
  const menu = (
    <div
      id={id}
      ref={panel}
      popover="auto"
      onToggle={(e) => setOpen(e.currentTarget.matches(':popover-open'))}
      className="finance-source-menu"
      role="group"
      aria-label={label}
    >
      <button type="button" disabled={!selected.length} onClick={() => change([])}>
        {i18n.t('Clear filter')}
      </button>
      {[...new Set([...values, ...selected])]
        .sort((a, b) => sourceLabel(a).localeCompare(sourceLabel(b), i18n.language))
        .map((value) => (
          <label key={value}>
            <input
              type="checkbox"
              checked={selected.includes(value)}
              onChange={(e) => change(e.target.checked ? [...selected, value] : selected.filter((v) => v !== value))}
            />
            {sourceLabel(value)}
          </label>
        ))}
    </div>
  );
  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="finance-filter-icon"
        aria-label={label}
        title={label}
        aria-controls={id}
        aria-expanded={open}
        data-active={!!selected.length}
        onClick={() => panel.current?.togglePopover()}
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M3 4h18l-7 8v6l-4 2v-8z" fill="currentColor" />
        </svg>
      </button>
      {typeof document === 'undefined' ? menu : createPortal(menu, document.body)}
    </>
  );
}

export function ActivityTable({
  entries,
  general = false,
  sort,
  direction,
  onSort,
  filters = {},
  onFilter,
  options = {},
}: {
  entries: Entry[];
  general?: boolean;
  sort?: string;
  direction?: 'asc' | 'desc';
  onSort?: (column: string) => void;
  filters?: Record<string, string>;
  onFilter?: (column: string, value: string) => void;
  options?: Record<string, string[]>;
}) {
  const [expanded, setExpanded] = useState('');
  const [local, setLocal] = useState<string[]>([]);
  const selected = onFilter ? (filters.kind || '').split('|').filter(Boolean) : local;
  const visible = onFilter || !local.length ? entries : entries.filter((row) => local.includes(row.kind));
  const heading = (label: string, column: string, filter = false) => (
    <span className="finance-th-tools">
      <button type="button" data-sort={sort === column ? direction : undefined} onClick={() => onSort?.(column)}>
        {label}
        {sort === column && <span className="visually-hidden">{direction === 'asc' ? 'ascending' : 'descending'}</span>}
      </button>
      {filter && (
        <SourceFilter
          values={options.kind ?? entries.map((row) => row.kind)}
          selected={selected}
          change={(values) => (onFilter ? onFilter('kind', values.join('|')) : setLocal(values))}
        />
      )}
    </span>
  );

  return (
    <>
      <div className="table-wrap">
        <table className={`table finance-table${general ? ' general' : ''}`} role="table">
          <colgroup>
            <col style={{ width: 190 }} />
            {general && <col style={{ width: '18%' }} />}
            <col style={{ width: 140 }} />
            <col />
            <col style={{ width: 130 }} />
          </colgroup>
          <thead role="rowgroup">
            <tr role="row">
              <th role="columnheader">{heading(i18n.t('Date'), 'createdAt')}</th>
              {general && <th role="columnheader">{heading(i18n.t('Partner'), 'userId', false)}</th>}
              <th role="columnheader">{heading(i18n.t('Source'), 'kind', true)}</th>
              <th role="columnheader">{heading(i18n.t('Description'), 'description')}</th>
              <th className="num" role="columnheader">
                {heading(i18n.t('Amount'), 'cents')}
              </th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {visible.map((row) => {
              const id = row.userId + ':' + row.id;
              const open = expanded === id;
              const toggle = () => setExpanded(open ? '' : id);
              return (
                <Fragment key={id}>
                  <tr
                    className={`finance-entry-row${row.detail ? ' finance-expandable' : ''}`}
                    role="row"
                    onClick={row.detail ? toggle : undefined}
                  >
                    <td className="finance-date" role="cell" data-label={i18n.t('Date')}>
                      {new Date(row.createdAt).toLocaleString(i18n.language)}
                    </td>
                    {general && (
                      <td className="finance-people" role="cell" data-label={i18n.t('Partner')}>
                        {row.partnerNames?.length ? (
                          row.partnerNames.map((name, i) => (
                            <Person key={i} name={name} id={row.partnerIds?.split(',')[i] || row.userId} />
                          ))
                        ) : (
                          <Person name={row.username} id={row.userId} />
                        )}
                      </td>
                    )}
                    <td className="finance-source" role="cell" data-label={i18n.t('Source')}>
                      {sourceLabel(row.kind)}
                    </td>
                    <td className="finance-description" role="cell" data-label={i18n.t('Description')}>
                      {row.detail ? (
                        <button type="button" className="finance-toggle" aria-expanded={open}>
                          {entryText(row)}
                        </button>
                      ) : (
                        <>
                          {entryText(row)}
                          <small className="finance-entry-id">{row.id}</small>
                        </>
                      )}
                    </td>
                    <td role="cell" data-label={i18n.t('Amount')} className="num finance-amount">
                      {row.kind === 'advance' ? '—' : <StatementAmount debtCents={row.cents} />}
                    </td>
                  </tr>
                  {open && row.detail && (
                    <tr role="row">
                      <td className="finance-detail" role="cell" colSpan={general ? 5 : 4}>
                        <EntryDetails row={row} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      {!visible.length && <p className="finance-empty">{i18n.t('No entries yet.')}</p>}
    </>
  );
}

const timestamp = (date: number) => new Date(date).toLocaleString(i18n.language);

export function EntryDetails({ row }: { row: Entry }) {
  const d = row.detail;
  if (!d) return null;
  if (!('type' in d)) return <ExpenseDetails item={d} />;
  return (
    <div className="finance-receipt">
      {d.type === 'transfer' ? (
        <TransferDetails movement={d.movement} embedded />
      ) : (
        <>
          <strong>
            {entryText(row)} · <StatementAmount debtCents={row.cents} />
          </strong>
          {d.type === 'payment' && (
            <>
              <p>
                {i18n.t('Paid by')} {row.username} · {i18n.t('Paid to')} {d.recipient || i18n.t('Unknown')}
              </p>
              {d.number != null && (
                <p>
                  {d.label} · {i18n.t('Installment')} #{d.number} · {i18n.t('Due date')} {d.due}
                  <small className="finance-entry-id">transfer:{d.transfer}</small>
                </p>
              )}
              {d.reversedAt != null && (
                <p>
                  {i18n.t('Reversal')} · {timestamp(d.reversedAt)} · {d.reversal}
                </p>
              )}
            </>
          )}
          {d.type === 'reversal' && (
            <>
              <p>
                {i18n.t('Partner')} · {row.username}
              </p>
              <p>
                {i18n.t('Original entry')} · {expenseText(d)} · <StatementAmount debtCents={d.cents} /> ·{' '}
                {timestamp(d.created)}
                <small className="finance-entry-id">{d.id}</small>
              </p>
            </>
          )}
          {d.type === 'filament' && (
            <>
              <p>
                {i18n.t('Consumer')} · {row.username} · {i18n.t('Reserve owner')} · {d.owner}
              </p>
              <p>
                {i18n.t('Spool')} #{d.spool} · {(d.mg / 1000).toLocaleString(i18n.language)} g · {i18n.t('Print job')} ·{' '}
                {d.job}
              </p>
              {d.request && (
                <p>
                  {i18n.t('Print request')} · {d.request} · v{d.version}
                </p>
              )}
            </>
          )}
          <p>
            {i18n.t('Recorded by')} {d.actor} · {timestamp(row.createdAt)}
          </p>
        </>
      )}
      <small className="finance-entry-id">{row.id}</small>
    </div>
  );
}

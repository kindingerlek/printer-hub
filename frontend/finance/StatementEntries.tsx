import i18n from '../i18n';
import type { Entry } from './types';
import { money, pageSize } from './types';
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

export function ActivityTable({ entries }: { entries: Entry[] }) {
  return (
    <>
      <div className="table-wrap">
        <table className="table finance-table">
          <thead>
            <tr>
              <th>{i18n.t('Date')}</th>
              <th>{i18n.t('Source')}</th>
              <th>{i18n.t('Description')}</th>
              <th className="num">{i18n.t('Amount')}</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((row) => (
              <tr key={row.id}>
                <td data-label={i18n.t('Date')}>{new Date(row.createdAt).toLocaleString()}</td>
                <td data-label={i18n.t('Source')}>
                  {(
                    {
                      expense: i18n.t('Shared expense'),
                      payment: i18n.t('Payment'),
                      reversal: i18n.t('Reversal'),
                    } as Record<string, string>
                  )[row.kind] || row.kind}
                </td>
                <td data-label={i18n.t('Description')}>
                  {row.description}
                  <small className="finance-entry-id">{row.id}</small>
                </td>
                <td data-label={i18n.t('Amount')} className="num finance-amount">
                  {money(row.cents)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!entries.length && <p className="finance-empty">{i18n.t('No entries yet.')}</p>}
    </>
  );
}

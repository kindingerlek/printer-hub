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
        Previous
      </Button>
      <span aria-live="polite">Page {Math.floor(offset / pageSize) + 1}</span>
      <Button size="small" disabled={!hasNext} onClick={() => onChange(offset + pageSize)}>
        Next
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
              <th>Date</th>
              <th>Source</th>
              <th>Description</th>
              <th className="num">Amount</th>
            </tr>
          </thead>
          <tbody>
            {entries.map((row) => (
              <tr key={row.id}>
                <td data-label="Date">{new Date(row.createdAt).toLocaleString()}</td>
                <td data-label="Source">
                  {({ expense: 'Shared expense', payment: 'Payment', reversal: 'Reversal' } as Record<string, string>)[
                    row.kind
                  ] || row.kind}
                </td>
                <td data-label="Description">
                  {row.description}
                  <small className="finance-entry-id">{row.id}</small>
                </td>
                <td data-label="Amount" className="num finance-amount">
                  {money(row.cents)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!entries.length && <p className="finance-empty">No entries yet.</p>}
    </>
  );
}

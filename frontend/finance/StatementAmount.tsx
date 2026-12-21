import { money } from './types';

// The ledger stores amounts owed as positive cents. Show the account holder's perspective.
export function StatementAmount({ debtCents }: { debtCents: number }) {
  if (!debtCents) return <span>{money(0)}</span>;
  const credit = debtCents < 0;
  return (
    <span className={credit ? 'finance-credit' : 'finance-debit'}>
      {credit ? '+' : '-'}
      {money(Math.abs(debtCents))}
    </span>
  );
}

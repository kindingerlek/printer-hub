export interface Entry {
  userId?: string;
  username?: string;
  partnerNames?: string[];
  detail?:
    | import('./ExpenseHistory').RecordItem
    | { type: 'transfer'; movement: import('./AssetTransfers').Movement }
    | {
        type: 'payment';
        actor: string;
        recipient: string | null;
        number: number | null;
        due: string | null;
        transfer: string | null;
        label: string | null;
        reversedAt: number | null;
        reversal: string | null;
      }
    | { type: 'reversal'; actor: string; id: string; description: string; created: number; cents: number }
    | {
        type: 'filament';
        actor: string;
        job: string;
        spool: number;
        owner: string;
        mg: number;
        request: string | null;
        version: number | null;
      };
  id: string;
  kind: string;
  description: string;
  cents: number;
  createdAt: number;
}
export interface Debts {
  transfers: { from: string; to: string; fromName: string; toName: string; cents: number }[];
  missingExpenses: number;
  missingPayments: number;
}
export interface MissingParty {
  id: string;
  kind: 'expense' | 'payment';
  description: string;
  cents: number;
  payerId: string | null;
}
export const pageSize = 10;
export { formatMoney as money } from '../currency';

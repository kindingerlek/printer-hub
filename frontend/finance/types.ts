export interface Entry {
  userId?: string;
  username?: string;
  partnerIds?: string;
  partnerNames?: string[];
  detail?:
    | import('./ExpenseHistory').RecordItem
    | { type: 'transfer'; movement: import('./AssetTransfers').Movement }
    | {
        type: 'payment';
        actorId?: string;
        actor: string;
        recipientId?: string;
        recipient: string | null;
        number: number | null;
        due: string | null;
        transfer: string | null;
        label: string | null;
        reversedAt: number | null;
        reversal: string | null;
      }
    | {
        type: 'reversal';
        actorId?: string;
        actor: string;
        id: string;
        description: string;
        printed?: string | null;
        created: number;
        cents: number;
      }
    | {
        type: 'filament';
        actorId?: string;
        actor: string;
        job: string;
        spool: number;
        ownerId?: string;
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

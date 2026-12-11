export interface Entry {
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
export interface MemberStatement {
  balance: number;
  entries: Entry[];
}
export const pageSize = 10;
export { formatMoney as money } from '../currency';

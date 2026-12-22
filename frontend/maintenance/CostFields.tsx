import i18n from '../i18n';
import { formatMoney } from '../currency';
import { Button } from '../components/Button';
import { parseAmount } from '../finance/ExpenseDialog';
import type { MaintenanceRecord, Part } from './model';

type Row = { key: number; name: string; quantity: string; price: string };
export type Costs = { rows: Row[]; extra: string };
let lastKey = 0;
const newKey = () => ++lastKey;
const cents = (value: string) => (value.trim() ? parseAmount(value) : 0);
const wrong = (value: string) => !!value.trim() && !parseAmount(value) && !/^0+([.,]0+)?$/.test(value.trim());
const typed = (amount: number) => (amount ? (amount / 100).toFixed(2).replace('.', ',') : '');

export const emptyCosts: Costs = { rows: [], extra: '' };
export const costsOf = (record: Pick<MaintenanceRecord, 'parts' | 'extraCents'>): Costs => ({
  rows: (record.parts || []).map((p) => ({
    key: newKey(),
    name: p.name,
    quantity: String(p.quantity),
    price: typed(p.unitCents),
  })),
  extra: typed(record.extraCents || 0),
});
export const wrongCosts = ({ rows, extra }: Costs) => wrong(extra) || rows.some((r) => wrong(r.price));
export const costsTotal = ({ rows, extra }: Costs) =>
  rows.reduce((sum, r) => sum + (Number(r.quantity) || 0) * cents(r.price), cents(extra));
export const costsBody = ({ rows, extra }: Costs): { parts: Part[]; extraCents: number } => ({
  parts: rows.map((r) => ({ name: r.name, quantity: Number(r.quantity), unitCents: cents(r.price) })),
  extraCents: cents(extra),
});

// The parts used and what they cost.
export function CostFields({ costs, change }: { costs: Costs; change: (costs: Costs) => void }) {
  const { rows, extra } = costs;
  const edit = (key: number, patch: Partial<Row>) =>
    change({ ...costs, rows: rows.map((r) => (r.key === key ? { ...r, ...patch } : r)) });
  return (
    <>
      {rows.map((r) => (
        <div className="maintenance-part" key={r.key}>
          <input
            aria-label={i18n.t('Part')}
            placeholder={i18n.t('Part')}
            value={r.name}
            required
            maxLength={120}
            onChange={(e) => edit(r.key, { name: e.target.value })}
          />
          <input
            aria-label={i18n.t('Quantity')}
            type="number"
            min={1}
            max={1000}
            value={r.quantity}
            required
            onChange={(e) => edit(r.key, { quantity: e.target.value })}
          />
          <input
            aria-label={i18n.t('Unit price')}
            placeholder={i18n.t('Unit price')}
            inputMode="decimal"
            value={r.price}
            onChange={(e) => edit(r.key, { price: e.target.value })}
          />
          <Button
            size="small"
            variant="ghost"
            aria-label={i18n.t('Remove part')}
            onClick={() => change({ ...costs, rows: rows.filter((x) => x.key !== r.key) })}
          >
            ✕
          </Button>
        </div>
      ))}
      <div>
        <Button
          size="small"
          disabled={rows.length >= 50}
          onClick={() => change({ ...costs, rows: [...rows, { key: newKey(), name: '', quantity: '1', price: '' }] })}
        >
          + {i18n.t('Add part')}
        </Button>
      </div>
      <div className="form-row">
        <label>
          {i18n.t('Other costs')}
          <input inputMode="decimal" value={extra} onChange={(e) => change({ ...costs, extra: e.target.value })} />
        </label>
        <p className="maintenance-total">
          {i18n.t('Total')} <strong>{formatMoney(costsTotal(costs))}</strong>
        </p>
      </div>
    </>
  );
}

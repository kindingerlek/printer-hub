import { Person } from '../components/Avatar';
import { PurchaseBuyers } from './Purchase';
import { useState } from 'react';
import type { User } from '../types';
import { Button } from '../components/Button';
import { useInlineFields } from './useInlineFields';
import { api } from '../api';
import { formatMoney } from '../currency';
import i18n from '../i18n';
import { SpoolDialog, spoolFields, type InventorySpool } from './SpoolDialog';
import type { Report } from './SpoolsPage';
import { SpoolReserves } from './SpoolReserves';

type Figures = Pick<Report, 'reserves' | 'totals' | 'expenses' | 'contributions'> & Partial<Pick<Report, 'usage'>>;
const number = (n: number) => n.toLocaleString(i18n.language, { maximumFractionDigits: 4 });

type ContributionProps = { spool: InventorySpool; report: Figures; users: User[]; reload: () => void };
function PartnerCosts({ spool, report, users, reload }: ContributionProps) {
  const id = spool.id;
  const [adding, setAdding] = useState(false);
  const summary = report.contributions?.find((r) => r.spool === id);
  const members = new Map<string, { name: string; paid: number; mg: number; material: number; expenses: number }>();
  function member(key: string, name: string) {
    if (!members.has(key)) members.set(key, { name, paid: 0, mg: 0, material: 0, expenses: 0 });
    return members.get(key)!;
  }
  for (const r of report.reserves) if (r.spool === id) member(r.owner, r.ownerName).paid += r.paid;
  for (const r of report.totals)
    if (r.spool === id) {
      const m = member(r.consumer, r.consumerName);
      m.mg += r.mg;
      m.material += r.cents;
    }
  for (const r of report.expenses ?? []) if (r.spool === id) member(r.member, r.memberName).expenses += r.cents;
  const labels = ['Partner', 'Contribution', 'Consumed (g)', 'Material cost', 'Allocated expenses', 'Total spent'];
  return (
    <div className="filament-costs">
      <div className="filament-costs-heading">
        <strong>{i18n.t('Contributions and spending by partner')}</strong>
        {!adding && (
          <Button size="small" disabled={!users.length} onClick={() => setAdding(true)}>
            {i18n.t('Add contributions')}
          </Button>
        )}
      </div>
      {adding && (
        <SpoolDialog
          users={users}
          link={spool}
          existing={summary}
          current={report.reserves.filter((r) => r.spool === id)}
          close={() => setAdding(false)}
          registered={() => {
            setAdding(false);
            reload();
          }}
        />
      )}
      {adding ? null : !members.size ? (
        <p className="finance-caption">{i18n.t('No contributions or spending yet.')}</p>
      ) : (
        <div className="table-wrap">
          <table className="table finance-table">
            <thead>
              <tr>
                {labels.map((label) => (
                  <th key={label}>{i18n.t(label)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Array.from(members, ([key, m]) => (
                <tr key={key}>
                  {[
                    <Person name={m.name} id={key} />,
                    formatMoney(m.paid),
                    number(m.mg / 1000),
                    formatMoney(m.material),
                    formatMoney(m.expenses),
                    formatMoney(m.material + m.expenses),
                  ].map((value, i) => (
                    <td key={labels[i]} data-label={i18n.t(labels[i])}>
                      {value}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// What is left of a spool, for the line with its name.
export function SpoolStock({ spool }: { spool: InventorySpool }) {
  const initial = spool.initial_weight ?? spool.filament.weight;
  const remaining = spool.remaining_weight;
  return (
    <div className="spool-stock">
      {initial != null && initial > 0 && remaining != null && (
        <progress aria-label={i18n.t('Remaining weight (g)')} value={remaining} max={initial} />
      )}
      <span>
        {remaining != null ? number(remaining) : '—'}
        {initial != null && ' / ' + number(initial)} g
      </span>
    </div>
  );
}

// For people who don't manage the inventory, and for spools that left it.
export function SpoolSummary({ id, report, addExpense }: { id: number; report: Figures; addExpense?: () => void }) {
  return (
    <section id="spool-details" className="filament-panel" aria-label={i18n.t('Spool details') + ' #' + id}>
      <SpoolReserves id={id} report={report} addExpense={addExpense} />
    </section>
  );
}

export function SpoolDetails({
  spool,
  report,
  saved,
  users,
  buyers = users,
  reload,
  addExpense,
}: ContributionProps & {
  addExpense?: () => void;
  buyers?: User[];
  saved: (updated: InventorySpool) => void;
}) {
  const f = spool.filament;
  const initial = spool.initial_weight ?? f.weight;
  const remaining = spool.remaining_weight;
  const original = spoolFields(spool);
  const { editable } = useInlineFields(original, async (key, value) => {
    saved(
      await api<InventorySpool>('/api/spoolman/spools/' + spool.id, 'PATCH', { ...original, [key]: value, original })
    );
  });
  const fields = [
    ['initialWeight', 'Initial weight (g)', 'number', initial],
    ['remainingWeight', 'Remaining weight (g)', 'number', remaining],
    ['spoolWeight', 'Empty spool weight (g)', 'number', spool.spool_weight ?? f.spool_weight],
    ['location', 'Location', 'text', spool.location],
    ['lotNumber', 'Lot number', 'text', spool.lot_nr],
    ['firstUsed', 'First used', 'date', spool.first_used],
    ['lastUsed', 'Last used', 'date', spool.last_used],
    ['comment', 'Comment', 'text', spool.comment],
  ] as const;
  return (
    <section id="spool-details" className="filament-panel" aria-label={i18n.t('Spool details') + ' #' + spool.id}>
      <div className="purchase-summary">
        <PurchaseBuyers spool={spool} buyers={buyers} saved={saved} />
        <div>
          <span>{i18n.t('Amount paid')}</span>
          {editable(
            'price',
            'Amount paid',
            spool.price != null ? formatMoney(Math.round(spool.price * 100)) : i18n.t('Not recorded'),
            'number'
          )}
        </div>
        <div>
          <span>{i18n.t('Total contributions')}</span>
          <strong>
            {formatMoney(report.reserves.filter((r) => r.spool === spool.id).reduce((sum, r) => sum + r.paid, 0))}
          </strong>
        </div>
      </div>
      <SpoolReserves id={spool.id} report={report} addExpense={addExpense} />
      <dl className="filament-properties">
        {fields.map(([key, label, type, value]) => (
          <div key={key} className={key === 'comment' ? 'filament-wide' : ''}>
            <dt>{i18n.t(label)}</dt>
            <dd>
              {editable(
                key,
                label,
                typeof value === 'number'
                  ? number(value)
                  : type === 'date' && value
                    ? new Date(value).toLocaleDateString(i18n.language, { timeZone: 'UTC' })
                    : value,
                type
              )}
            </dd>
          </div>
        ))}
      </dl>
      <p className="finance-caption">{i18n.t('Stock changes do not recalculate contributions or past usage.')}</p>
      <PartnerCosts spool={spool} report={report} users={users} reload={reload} />
    </section>
  );
}

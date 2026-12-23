import { useLayoutEffect, useRef, useState } from 'react';
import { Avatar, Person } from '../components/Avatar';
import { Button } from '../components/Button';
import { formatMoney } from '../currency';
import i18n from '../i18n';
import type { Report } from './SpoolsPage';

type Figures = Pick<Report, 'reserves'> & Partial<Pick<Report, 'usage'>>;
const grams = (mg: number) => (mg / 1000).toLocaleString(i18n.language, { maximumFractionDigits: 1 }) + ' g';

// What each owner has left of a spool, what they printed from it and what other
// people's prints took, in milligrams. Together they are the owner's area.
export function reserveShares(id: number, report: Figures) {
  return report.reserves
    .filter((r) => r.spool === id)
    .map((r) => {
      const others = new Map<string, { name: string; mg: number }>();
      let own = 0;
      for (const u of report.usage ?? []) {
        if (u.spool !== id || u.owner !== r.owner) continue;
        if (u.consumer === r.owner) own += u.mg;
        else {
          const taken = others.get(u.consumer) ?? { name: u.consumerName, mg: 0 };
          taken.mg += u.mg;
          others.set(u.consumer, taken);
        }
      }
      const taken = Array.from(others.values()).reduce((sum, o) => sum + o.mg, 0);
      return { ...r, own, taken, others, total: r.remaining + own + taken };
    })
    .sort((a, b) => b.total - a.total);
}

export function SpoolReserves({ id, report, addExpense }: { id: number; report: Figures; addExpense?: () => void }) {
  const shares = reserveShares(id, report);
  const shown = shares.filter((s) => s.total > 0);
  const empty = shares.filter((s) => !(s.total > 0));
  const [selected, setSelected] = useState<string>();
  const [enlarged, setEnlarged] = useState(false);
  const chart = useRef<HTMLUListElement>(null);
  const sizes = shown.map((s) => s.total).join();
  // Small areas get a minimum size in CSS. Say so when that changes the proportions.
  useLayoutEffect(() => {
    const list = chart.current;
    if (!list) return;
    const totals = sizes.split(',').map(Number);
    const sum = totals.reduce((a, b) => a + b, 0);
    const measure = () => {
      const areas = Array.from(list.children, (el) => el.clientWidth * el.clientHeight);
      const area = areas.reduce((a, b) => a + b, 0);
      if (area) setEnlarged(areas.some((a, i) => Math.abs(a / area - totals[i] / sum) > 0.02));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, [sizes]);
  const left = shares.reduce((sum, s) => sum + s.remaining, 0);
  const detail = shown.find((s) => s.owner === selected);
  return (
    <div className="spool-reserves">
      <div className="filament-costs-heading">
        <strong>
          {i18n.t('Filament reserves')}
          {shares.length > 0 && ' · ' + grams(left)}
        </strong>
        {addExpense && (
          <Button size="small" onClick={addExpense}>
            {i18n.t('Add expense')}
          </Button>
        )}
      </div>
      {!shares.length && <p className="finance-caption">{i18n.t('No reserves on this spool.')}</p>}
      {shown.length > 0 && (
        <>
          <ul className="reserve-chart" ref={chart}>
            {shown.map((s) => (
              <li key={s.owner} style={{ flexGrow: s.total }}>
                <button
                  type="button"
                  aria-expanded={selected === s.owner}
                  aria-label={[
                    s.ownerName,
                    i18n.t('Available balance') + ' ' + grams(s.remaining),
                    i18n.t('Own usage') + ' ' + grams(s.own),
                    i18n.t('Used by others') + ' ' + grams(s.taken),
                  ].join(', ')}
                  onClick={() => setSelected(selected === s.owner ? undefined : s.owner)}
                >
                  {s.own > 0 && <span className="reserve-fill reserve-own" style={{ flexGrow: s.own }} />}
                  {s.taken > 0 && <span className="reserve-fill reserve-others" style={{ flexGrow: s.taken }} />}
                  {s.remaining > 0 && <span className="reserve-fill" style={{ flexGrow: s.remaining }} />}
                  <span className="reserve-label">
                    <span className="reserve-owner">
                      <Avatar name={s.ownerName} id={s.owner} />
                      <span className="reserve-extra">{s.ownerName}</span>
                    </span>
                    <strong>{grams(s.remaining)}</strong>
                    {s.own > 0 && <span className="reserve-extra">{i18n.t('Own use', { amount: grams(s.own) })}</span>}
                    {s.taken > 0 && (
                      <span className="reserve-extra reserve-taken">
                        {i18n.t('Taken by others', { amount: grams(s.taken) })}
                      </span>
                    )}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {detail && (
            <div className="reserve-detail" role="status">
              <Person name={detail.ownerName} id={detail.owner} />
              <span>
                {i18n.t('Available balance')} {grams(detail.remaining)}
                {shares.length > 1 && left > 0 && ` (${Math.round((100 * detail.remaining) / left)}%)`}
              </span>
              <span>
                {i18n.t('Initial share')} {grams(detail.initial)}
              </span>
              <span>
                {i18n.t('Contribution')} {formatMoney(detail.paid)}
              </span>
              {detail.own > 0 && <span>{i18n.t('Own use', { amount: grams(detail.own) })}</span>}
              {Array.from(detail.others, ([key, o]) => (
                <span className="reserve-taken" key={key}>
                  −{grams(o.mg)} · {o.name}
                </span>
              ))}
            </div>
          )}
          <p className="reserve-legend">
            <span className="reserve-key">{i18n.t('Available balance')}</span>
            <span className="reserve-key reserve-own">{i18n.t('Own usage')}</span>
            <span className="reserve-key reserve-others">{i18n.t('Used by others')}</span>
          </p>
          {enlarged && <p className="finance-caption">{i18n.t('Small areas are enlarged for reading.')}</p>}
        </>
      )}
      {empty.length > 0 && (
        <p className="finance-caption">
          {i18n.t('No balance')}: {empty.map((s) => s.ownerName).join(', ')}
        </p>
      )}
    </div>
  );
}

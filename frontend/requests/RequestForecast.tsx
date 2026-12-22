import { useEffect, useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { can } from '../permissions';
import type { Forecast } from '../../lib/cost-forecast';
import type { RequestItem, User } from '../types';
import { brl, brlCents, originOf } from './costText';

// The same condition as for the queue: material, time and weight are known.
export const isPrintReady = (item: RequestItem) =>
  /\.(gcode|gx)$/i.test(item.fileName) && !!item.estimate && !!item.material && (item.grams ?? 0) > 0;
const mayView = (user: User, item: RequestItem) => can(user, 'costs:view', item.ownerId === user.id ? 'own' : 'all');

export function ForecastDetails({ forecast }: { forecast: Forecast | null }) {
  if (!forecast) return <p className="request-notes">{i18n.t('No forecast: approved without one.')}</p>;
  const { lines, energy } = forecast;
  return (
    <>
      <ul className="cost-lines">
        {lines.map((line) => (
          <li key={line.colorIndex}>
            <span>
              <strong>
                {[line.material || i18n.t('Material'), line.roll?.name].filter(Boolean).join(' · ')}
                {line.roll?.spoolmanId != null && ` #${line.roll.spoolmanId}`}
              </strong>
              <small>{originOf(line)}</small>
            </span>
            <span>{line.cents == null ? i18n.t('Pending') : brlCents(line.cents)}</span>
          </li>
        ))}
        <li>
          <span>
            <strong>{i18n.t('Energy')}</strong>
            <small>
              {energy
                ? `${Number(energy.kwh)} kWh × ${brl(Number(energy.tariff), 6)} · ${i18n.t(energy.source === 'default' ? 'Default tariff, estimated energy' : 'Entered by hand')}`
                : i18n.t('Not included')}
            </small>
          </span>
          {energy?.cents != null && <span>{brlCents(energy.cents)}</span>}
        </li>
      </ul>
      <p className="cost-total">
        <span>{i18n.t('Expected cost')}</span>
        <strong>
          {forecast.totalCents == null
            ? i18n.t('Pending ({{amount}} known)', { amount: brlCents(forecast.knownCents) })
            : brlCents(forecast.totalCents)}
        </strong>
      </p>
    </>
  );
}

export interface FinalCost {
  version: number;
  outcome: string;
  state: 'pending' | 'waived' | 'closed';
  sharedCents?: number;
  sharedGrams?: number;
  otherCents?: number;
  forecastCents?: number | null;
}
// What each print of the request was charged, next to what was expected.
export function FinalCosts({ list }: { list: FinalCost[] }) {
  return (
    <>
      {list.map((entry, index) => {
        const total = (entry.sharedCents || 0) + (entry.otherCents || 0);
        const parts = [
          `${i18n.t('Version')} ${entry.version}`,
          ...(entry.state === 'closed'
            ? [
                entry.sharedCents && `${i18n.t('Owed to the owners of the roll')}: ${brlCents(entry.sharedCents)}`,
                entry.otherCents && `${i18n.t('Energy and other material')}: ${brlCents(entry.otherCents)}`,
                entry.forecastCents != null && `${i18n.t('Expected cost')}: ${brlCents(entry.forecastCents)}`,
              ]
            : []),
        ].filter(Boolean);
        return (
          <p className="cost-total" key={index}>
            <span>
              {i18n.t('Charged for the print')}
              <small>{parts.join(' · ')}</small>
            </span>
            <strong>
              {entry.state === 'closed'
                ? brlCents(total)
                : i18n.t(entry.state === 'waived' ? 'Not charged' : 'Awaiting closing')}
            </strong>
          </p>
        );
      })}
    </>
  );
}

// The forecast as it was approved, for those who may see this request's costs.
export function RequestForecast({ item, user }: { item: RequestItem; user: User }) {
  const [forecast, setForecast] = useState<Forecast | null | undefined>(undefined),
    [final, setFinal] = useState<FinalCost[]>([]),
    [error, setError] = useState('');
  const shown =
    isPrintReady(item) &&
    !!item.decidedAt &&
    (item.status === 'approved' || item.status === 'cancelled') &&
    mayView(user, item);
  useEffect(() => {
    let active = true;
    setForecast(undefined);
    setError('');
    if (shown)
      api<{ forecast: Forecast | null; final: FinalCost[] }>(`/api/print-requests/${encodeURIComponent(item.id)}/cost`)
        .then((result) => {
          if (!active) return;
          setForecast(result.forecast);
          setFinal(result.final);
        })
        .catch((err: Error) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [item.id, item.version, shown]);
  if (!shown) return null;
  return (
    <section className="request-cost">
      <span className="request-detail-label">{i18n.t('Cost forecast')}</span>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {forecast !== undefined && <ForecastDetails forecast={forecast} />}
      {forecast !== undefined && <FinalCosts list={final} />}
    </section>
  );
}

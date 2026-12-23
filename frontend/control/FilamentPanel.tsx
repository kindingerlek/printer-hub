import i18n from '../i18n';
import { Button } from '../components/Button';
import type { ControlPrinter, Slot, Spool } from './types';
import { formatNumber } from '../number';

export function FilamentPanel({
  printer,
  spools,
  readOnly,
  refresh,
}: {
  printer: ControlPrinter;
  spools: Spool[];
  readOnly: boolean;
  refresh: () => void;
}) {
  const slots: Slot[] = printer.slots?.length
    ? printer.slots
    : [{ index: 0, color: null, type: '', ready: true, single: true }];
  return (
    <section className="panel ctl-filament" aria-labelledby="ctl-fil-h">
      <div className="panel-head">
        <h3 id="ctl-fil-h">{i18n.t('Filament')}</h3>
        {printer.slots && !readOnly && (
          <Button size="small" variant="ghost" id="ctl-slots-refresh" disabled={!printer.online} onClick={refresh}>
            {i18n.t('Refresh')}
          </Button>
        )}
      </div>
      <div id="ctl-slots">
        {slots.map((slot) => {
          const roll = spools.find((spool) => spool.printerId === printer.id && spool.slot === slot.index),
            color = roll?.color || slot.color;
          const title = roll?.spoolmanId
            ? `Spoolman #${roll.spoolmanId} · ${roll.stale ? i18n.t('Balance out of date') : i18n.t('Up to date')} · ${roll.spoolmanUpdatedAt ? new Date(roll.spoolmanUpdatedAt).toLocaleString(i18n.language) : '—'}`
            : roll
              ? i18n.t(
                  '{{remaining}} g of {{capacity}} g left (estimated from {{used}} g printed since {{date}}{{current}})',
                  {
                    remaining: formatNumber(roll.remainingGrams),
                    capacity: formatNumber(roll.capacityGrams),
                    used: Math.round(roll.usedGrams),
                    date: new Date(roll.baseAt).toLocaleDateString(i18n.language),
                    current: Math.round(roll.liveGrams)
                      ? i18n.t(', including {{used}} g from the print running now', {
                          used: Math.round(roll.liveGrams),
                        })
                      : '',
                  }
                )
              : undefined;
          return (
            <div
              key={slot.index}
              data-link={roll && `#control/${encodeURIComponent(printer.id)}/spool/${roll.id}`}
              className={`spool${slot.ready ? '' : ' empty'}${roll?.percent != null && roll.percent < 15 ? ' low' : ''}`}
              title={title}
            >
              <div className="spool-reel">
                <span className="spool-color" style={color ? { background: `rgb(${color.join(',')})` } : undefined} />
              </div>
              <span className="spool-type">
                {!slot.ready
                  ? i18n.t('Empty')
                  : roll?.material || slot.type || (slot.single ? i18n.t('Spool') : i18n.t('Unknown'))}
              </span>
              <span className="spool-meta">
                {roll?.spoolmanId
                  ? `Spoolman #${roll.spoolmanId} · ${roll.spoolmanMissing || roll.spoolmanArchived ? i18n.t('Unavailable') : roll.stale ? i18n.t('Out of date') : new Date(roll.spoolmanUpdatedAt!).toLocaleString(i18n.language)}`
                  : slot.single
                    ? roll?.brand || i18n.t('Single extruder')
                    : `Slot ${slot.index + 1}${roll?.brand ? ` · ${roll.brand}` : ''}`}
              </span>
              {roll && (
                <div className="spool-bar">
                  <div style={{ width: `${Math.max(0, Math.min(100, roll.percent ?? 0))}%` }} />
                </div>
              )}
              <span className="spool-left">
                {roll?.spoolmanId && (roll.remainingGrams == null || roll.percent == null)
                  ? `${formatNumber(roll.remainingGrams)} g`
                  : roll
                    ? i18n.t('{{remaining}} g left · {{percent}}%', {
                        remaining: formatNumber(roll.remainingGrams),
                        percent: roll.percent,
                      })
                    : slot.ready
                      ? i18n.t('Roll not set')
                      : ''}
              </span>
              <div className="spool-actions">
                {slot.ready && !readOnly && (
                  <>
                    <Button size="small" onClick={() => window.ControlBridge.openRoll('new', printer, slot, roll)}>
                      {i18n.t('New roll')}
                    </Button>
                    {roll && (
                      <Button
                        size="small"
                        variant="ghost"
                        onClick={() => window.ControlBridge.openRoll('adjust', printer, slot, roll)}
                      >
                        {i18n.t('Adjust')}
                      </Button>
                    )}
                  </>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

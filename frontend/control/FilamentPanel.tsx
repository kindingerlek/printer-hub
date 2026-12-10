import { Button } from '../components/Button';
import type { ControlPrinter, Slot, Spool } from './types';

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
        <h3 id="ctl-fil-h">Filament</h3>
        {printer.slots && (
          <Button
            size="small"
            variant="ghost"
            id="ctl-slots-refresh"
            disabled={readOnly || !printer.online}
            onClick={refresh}
          >
            Refresh
          </Button>
        )}
      </div>
      <div id="ctl-slots">
        {slots.map((slot) => {
          const roll = spools.find((spool) => spool.printerId === printer.id && spool.slot === slot.index),
            color = roll?.color || slot.color;
          const title = roll
            ? `${roll.remainingGrams} g of ${roll.capacityGrams} g left (estimated from ${Math.round(roll.usedGrams)} g printed since ${new Date(roll.baseAt).toLocaleDateString()}${Math.round(roll.liveGrams) ? `, including ${Math.round(roll.liveGrams)} g from the print running now` : ''})`
            : undefined;
          return (
            <div
              key={slot.index}
              className={`spool${slot.ready ? '' : ' empty'}${roll?.percent != null && roll.percent < 15 ? ' low' : ''}`}
              title={title}
            >
              <div className="spool-reel">
                <span className="spool-color" style={color ? { background: `rgb(${color.join(',')})` } : undefined} />
              </div>
              <span className="spool-type">
                {!slot.ready ? 'Empty' : roll?.material || slot.type || (slot.single ? 'Spool' : 'Unknown')}
              </span>
              <span className="spool-meta">
                {slot.single
                  ? roll?.brand || 'Single extruder'
                  : `Slot ${slot.index + 1}${roll?.brand ? ` · ${roll.brand}` : ''}`}
              </span>
              {roll && (
                <div className="spool-bar">
                  <div style={{ width: `${Math.max(0, Math.min(100, roll.percent ?? 0))}%` }} />
                </div>
              )}
              <span className="spool-left">
                {roll ? `${roll.remainingGrams} g left · ${roll.percent}%` : slot.ready ? 'Roll not set' : ''}
              </span>
              <div className="spool-actions">
                {slot.ready && !readOnly && (
                  <>
                    <Button size="small" onClick={() => window.ControlBridge.openRoll('new', printer, slot, roll)}>
                      New roll
                    </Button>
                    {roll && (
                      <Button
                        size="small"
                        variant="ghost"
                        onClick={() => window.ControlBridge.openRoll('adjust', printer, slot, roll)}
                      >
                        Adjust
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

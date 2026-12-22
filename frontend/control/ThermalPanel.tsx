import i18n from '../i18n';
import { SlidingThumb } from '../components/SlidingThumb';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../components/Button';
import { degree } from './types';
import type { ControlPrinter, Send } from './types';

function Heater({
  name,
  label,
  temperature,
  max,
  disabled,
  send,
}: {
  name: string;
  label: string;
  temperature?: { cur?: number; target?: number };
  max: number;
  disabled: boolean;
  send: Send;
}) {
  const [value, setValue] = useState(String(Math.round(temperature?.target || 0))),
    editing = useRef(false),
    rangeChanged = useRef(false);
  useEffect(() => {
    if (!editing.current) setValue(String(Math.round(temperature?.target || 0)));
  }, [temperature?.target]);
  const apply = () => {
    if (disabled || value === '') return;
    const target = Math.min(max, Math.max(0, Number(value)));
    if (!Number.isFinite(target)) return;
    editing.current = false;
    void send({ action: 'temp', heater: name, target }, `${label} → ${target}°C`);
  };
  return (
    <div
      className="ctl-row"
      style={{ '--fill': `${Math.min(100, ((temperature?.cur || 0) / max) * 100)}%` } as React.CSSProperties}
    >
      <span className="ctl-row-label">{label}</span>
      <span className="ctl-row-cur">
        {degree(temperature?.cur)} <small>/ {temperature?.target ? degree(temperature.target) : 'off'}</small>
      </span>
      <input
        type="range"
        min="0"
        max={max}
        step="1"
        aria-label={i18n.t('{{name}} target', { name: label })}
        disabled={disabled}
        value={value || 0}
        onFocus={() => {
          editing.current = true;
        }}
        onChange={(event) => {
          rangeChanged.current = true;
          setValue(event.target.value);
        }}
        onPointerUp={() => {
          if (rangeChanged.current) {
            rangeChanged.current = false;
            apply();
          }
        }}
        onKeyUp={(event) => {
          if (
            ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)
          )
            if (rangeChanged.current) {
              rangeChanged.current = false;
              apply();
            }
        }}
      />
      <input
        type="number"
        min="0"
        max={max}
        step="1"
        className="ctl-num"
        aria-label={i18n.t('{{name}} target °C', { name: label })}
        disabled={disabled}
        value={value}
        onFocus={() => {
          editing.current = true;
        }}
        onBlur={() => {
          editing.current = false;
        }}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Enter') {
            event.preventDefault();
            apply();
          }
        }}
      />
      <Button size="small" disabled={disabled} onClick={apply}>
        {i18n.t('Set')}
      </Button>
    </div>
  );
}
function Fan({
  label,
  name,
  pct,
  settable,
  disabled,
  send,
}: {
  label: string;
  name: string;
  pct: number | null;
  settable: boolean;
  disabled: boolean;
  send: Send;
}) {
  const [value, setValue] = useState(pct ?? 0),
    editing = useRef(false),
    changed = useRef(false);
  useEffect(() => {
    if (!editing.current) setValue(pct ?? 0);
  }, [pct]);
  const apply = () => {
    if (!disabled) {
      editing.current = false;
      void send({ action: 'fan', fan: name, pct: value }, `${label} → ${value}%`);
    }
  };
  return (
    <div className="ctl-row fan">
      <span className="ctl-row-label">{label}</span>
      <span className="ctl-row-cur">{pct == null && !editing.current ? '—' : `${Math.round(value)}%`}</span>
      {settable && (
        <input
          type="range"
          min="0"
          max="100"
          step="5"
          aria-label={i18n.t('{{name}} speed', { name: label })}
          value={value}
          disabled={disabled}
          onPointerDown={() => {
            editing.current = true;
          }}
          onChange={(event) => {
            editing.current = true;
            changed.current = true;
            setValue(Number(event.target.value));
          }}
          onPointerUp={() => {
            if (changed.current) {
              changed.current = false;
              apply();
            }
          }}
          onKeyUp={(event) => {
            if (
              ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(
                event.key
              )
            )
              if (changed.current) {
                changed.current = false;
                apply();
              }
          }}
        />
      )}
    </div>
  );
}
function Speed({ printer, disabled, send }: { printer: ControlPrinter; disabled: boolean; send: Send }) {
  const speed = printer.speed,
    [value, setValue] = useState(speed?.value ?? 0),
    editing = useRef(false),
    changed = useRef(false);
  useEffect(() => {
    if (!editing.current) setValue(speed?.value ?? 0);
  }, [speed?.value]);
  if (!speed) return null;
  const apply = () => {
    if (!disabled) {
      editing.current = false;
      void send({ action: 'speed', value }, `Speed → ${value}%`);
    }
  };
  return (
    <div className="ctl-row speed">
      <span className="ctl-row-label">{i18n.t('Print speed')}</span>
      {speed.kind === 'mode' ? (
        <div className="seg" role="radiogroup" aria-label={i18n.t('Print speed mode')}>
          <SlidingThumb />
          {speed.options?.map((option) => (
            <button
              key={option.value}
              type="button"
              role="radio"
              disabled={disabled}
              aria-checked={Number(speed.value) === Number(option.value)}
              onClick={() => void send({ action: 'speed', value: option.value }, `Speed → ${i18n.t(option.label)}`)}
            >
              {i18n.t(option.label)}
            </button>
          ))}
        </div>
      ) : (
        <>
          <span className="ctl-row-cur">{value}%</span>
          <input
            type="range"
            min={speed.min}
            max={speed.max}
            step="5"
            aria-label={i18n.t('Print speed percent')}
            value={value}
            disabled={disabled}
            onPointerDown={() => {
              editing.current = true;
            }}
            onChange={(event) => {
              editing.current = true;
              changed.current = true;
              setValue(Number(event.target.value));
            }}
            onPointerUp={() => {
              if (changed.current) {
                changed.current = false;
                apply();
              }
            }}
            onKeyUp={(event) => {
              if (
                ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(
                  event.key
                )
              )
                if (changed.current) {
                  changed.current = false;
                  apply();
                }
            }}
          />
        </>
      )}
    </div>
  );
}
export function ThermalPanel({
  printer,
  send,
  readOnly,
  locked = false,
  speedReadOnly = readOnly,
}: {
  printer: ControlPrinter;
  send: Send;
  readOnly: boolean;
  locked?: boolean;
  speedReadOnly?: boolean;
}) {
  const ctl = printer.capabilities?.control || {},
    disabled = locked || !printer.online || readOnly,
    heaters = ctl.temps || [],
    limits = ctl.limits || { nozzle: 300, bed: 110 },
    fans = { part: printer.fans?.part ?? null, ...printer.fans };
  const presets = [
    { label: 'PLA', nozzle: 210, bed: 60 },
    { label: 'PETG', nozzle: 240, bed: 80 },
    { label: 'ABS', nozzle: 255, bed: 100 },
    { label: 'Cool down', nozzle: 0, bed: 0 },
  ];
  return (
    <section className="panel ctl-thermal" aria-labelledby="ctl-temps-h">
      <div className="panel-head">
        <h3 id="ctl-temps-h">{i18n.t('Temperatures')}</h3>
        {printer.online && !readOnly && (
          <div className="presets" id="ctl-presets">
            {presets.map((preset) => (
              <Button
                key={preset.label}
                size="small"
                variant={preset.nozzle ? 'default' : 'ghost'}
                disabled={disabled}
                onClick={async () => {
                  await send({
                    action: 'temp',
                    heater: 'nozzle',
                    target: Math.min(preset.nozzle, limits.nozzle ?? preset.nozzle),
                  });
                  await send(
                    { action: 'temp', heater: 'bed', target: Math.min(preset.bed, limits.bed ?? preset.bed) },
                    preset.nozzle
                      ? i18n.t('Preheating for {{material}}', { material: i18n.t(preset.label) })
                      : i18n.t('Cooling down')
                  );
                }}
              >
                {i18n.t(preset.label)}
              </Button>
            ))}
          </div>
        )}
      </div>
      <div id="ctl-temps">
        {!heaters.length ? (
          <p className="dlg-hint">{i18n.t('Temperature control isn’t available for this printer.')}</p>
        ) : (
          <>
            {heaters
              .filter((name) => ['nozzle', 'bed'].includes(name))
              .map((name) => (
                <Heater
                  key={name}
                  name={name}
                  label={name === 'nozzle' ? i18n.t('Nozzle') : i18n.t('Bed')}
                  temperature={printer.temps?.[name]}
                  max={limits[name] ?? (name === 'nozzle' ? 300 : 110)}
                  disabled={disabled}
                  send={send}
                />
              ))}
            {printer.temps?.chamber && (
              <div className="ctl-row readonly">
                <span className="ctl-row-label">{i18n.t('Chamber')}</span>
                <span className="ctl-row-cur">{degree(printer.temps.chamber.cur)}</span>
              </div>
            )}
          </>
        )}
      </div>
      <h3 className="sub-h">{i18n.t('Fans & speed')}</h3>
      <div id="ctl-fans">
        {Object.entries(fans)
          .filter(([name, pct]) => pct != null || ctl.fans?.includes(name))
          .map(([name, pct]) => (
            <Fan
              key={name}
              name={name}
              label={
                (
                  { part: i18n.t('Part fan'), aux: i18n.t('Aux fan'), chamber: i18n.t('Chamber fan') } as Record<
                    string,
                    string
                  >
                )[name] || name
              }
              pct={pct ?? null}
              settable={!!ctl.fans?.includes(name)}
              disabled={disabled}
              send={send}
            />
          ))}
      </div>
      <Speed printer={printer} disabled={locked || !printer.online || speedReadOnly} send={send} />
    </section>
  );
}

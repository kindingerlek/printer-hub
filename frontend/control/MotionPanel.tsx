import i18n from '../i18n';
import { SlidingThumb } from '../components/SlidingThumb';
import { useState } from 'react';
import { Button } from '../components/Button';
import type { ControlPrinter, Send } from './types';
import { busyStatuses } from './types';

export function MotionPanel({ printer, send, readOnly }: { printer: ControlPrinter; send: Send; readOnly: boolean }) {
  const [step, setStep] = useState(10),
    busy = busyStatuses.includes(printer.status);
  const enabled = printer.online && !!printer.capabilities?.control?.jog && !busy && !readOnly;
  const jog = (axis: string, direction: number) => {
    if (enabled) void send({ action: 'jog', axis, distance: step * direction });
  };
  const home = (axes: string) => {
    if (enabled) void send({ action: 'home', axes }, i18n.t('Homing {{axes}}', { axes: axes.toUpperCase() }));
  };
  const activate = (run: () => void) => ({
    onClick: run,
    onKeyDown: (event: React.KeyboardEvent) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        run();
      }
    },
  });
  const wedges = [
    {
      axis: 'y',
      dir: 1,
      label: 'Y plus',
      path: 'M100 100 L29.3 29.3 A100 100 0 0 1 170.7 29.3 Z',
      x: 100,
      y: 32,
      text: 'Y+',
    },
    {
      axis: 'x',
      dir: 1,
      label: 'X plus',
      path: 'M100 100 L170.7 29.3 A100 100 0 0 1 170.7 170.7 Z',
      x: 172,
      y: 104,
      text: 'X+',
    },
    {
      axis: 'y',
      dir: -1,
      label: 'Y minus',
      path: 'M100 100 L170.7 170.7 A100 100 0 0 1 29.3 170.7 Z',
      x: 100,
      y: 178,
      text: 'Y−',
    },
    {
      axis: 'x',
      dir: -1,
      label: 'X minus',
      path: 'M100 100 L29.3 170.7 A100 100 0 0 1 29.3 29.3 Z',
      x: 28,
      y: 104,
      text: 'X−',
    },
  ];
  return (
    <section className="panel ctl-motion" aria-labelledby="ctl-motion-h">
      <div className="panel-head">
        <h3 id="ctl-motion-h">{i18n.t('Move')}</h3>
        <div className="seg" role="radiogroup" aria-label={i18n.t('Step size')} id="ctl-step">
          <SlidingThumb />
          {[0.1, 1, 10, 50].map((value) => (
            <button key={value} type="button" role="radio" aria-checked={step === value} onClick={() => setStep(value)}>
              {value}
            </button>
          ))}
        </div>
      </div>
      <div className="motion-grid">
        <svg className="jog" viewBox="0 0 200 200" role="group" aria-label={i18n.t('XY jog')}>
          {wedges.map((w) => (
            <g
              key={w.label}
              className={`wedge${enabled ? '' : ' disabled'}`}
              role="button"
              tabIndex={0}
              aria-label={w.label}
              aria-disabled={!enabled}
              {...activate(() => jog(w.axis, w.dir))}
            >
              <path d={w.path} />
              <text x={w.x} y={w.y}>
                {w.text}
              </text>
            </g>
          ))}
          <g
            className={`hub${enabled ? '' : ' disabled'}`}
            role="button"
            tabIndex={0}
            aria-label={i18n.t('Home X and Y')}
            aria-disabled={!enabled}
            {...activate(() => home('xy'))}
          >
            <circle cx="100" cy="100" r="30" />
            <text x="100" y="105">
              ⌂ XY
            </text>
          </g>
        </svg>
        <div className="z-col" role="group" aria-label={i18n.t('Z jog')}>
          <Button
            disabled={!enabled}
            aria-label={i18n.t('Z up')}
            onClick={() => void send({ action: 'jog', axis: 'z', distance: Math.min(step, 10) })}
          >
            Z+
          </Button>
          <Button disabled={!enabled} onClick={() => home('z')}>
            ⌂ Z
          </Button>
          <Button
            disabled={!enabled}
            aria-label={i18n.t('Z down')}
            onClick={() => void send({ action: 'jog', axis: 'z', distance: -Math.min(step, 10) })}
          >
            Z−
          </Button>
        </div>
        <div className="home-col">
          <Button disabled={!enabled} onClick={() => home('xyz')}>
            {i18n.t('⌂ Home all')}
          </Button>
        </div>
      </div>
      <p className="dlg-hint">
        {!printer.online
          ? i18n.t('Printer offline.')
          : busy
            ? i18n.t('Movement is locked while a print is running.')
            : i18n.t('Home the axes before moving. Moves are relative, in mm.')}
      </p>
    </section>
  );
}

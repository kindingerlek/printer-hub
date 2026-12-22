import i18n from '../i18n';
import { can, currentUser, mayStop } from '../permissions';
import type { User } from '../types';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { PowerControls, type PowerPrinter } from './PowerControls';
import { FullscreenButton } from '../components/FullscreenButton';
import { CameraEmpty } from '../camera/CameraEmpty';
import { CameraOverlay } from '../camera/CameraOverlay';

interface Printer {
  id: string;
  name: string;
  model?: string;
  host?: string;
  type: string;
  status: string;
  online: boolean;
  ownJob?: string;
  error?: string;
  camera?: string;
  light?: boolean;
  capabilities?: Record<string, boolean>;
  temps?: Record<string, { cur?: number; target?: number }>;
  power?: PowerPrinter['power'];
  automations?: PowerPrinter['automations'];
  job?: {
    file?: string;
    thumb?: boolean;
    stage?: string;
    estimate?: number;
    progress?: number;
    totalLayers?: number;
    layer?: number;
    elapsed?: number;
    remaining?: number;
  };
}
declare global {
  interface Window {
    PrinterDashboard: {
      list: () => Printer[];
      attach: (id: string, el: HTMLElement) => void;
      detach: (id: string, el: HTMLElement) => void;
      reloadCamera: (id: string) => Promise<boolean>;
      fullscreen: (id: string) => void;
      openFiles: (id: string) => void;
      confirmCancel: (id: string, go: () => void) => void;
      recording: (id: string) => boolean;
    };
  }
}
const labels: Record<string, string> = {
  offline: 'Offline',
  idle: 'Ready',
  preparing: 'Preparing',
  heating: 'Heating',
  printing: 'Printing',
  pausing: 'Pausing',
  paused: 'Paused',
  cancelling: 'Cancelling',
  completed: 'Done',
  busy: 'Busy',
  error: 'Error',
};
const active = ['printing', 'pausing', 'paused', 'heating'];
function duration(seconds?: number) {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  const value = Math.max(0, Math.round(seconds)),
    hours = Math.floor(value / 3600),
    minutes = Math.floor((value % 3600) / 60);
  return hours ? `${hours}h ${minutes}m` : `${minutes}m`;
}
const degree = (value?: number) => (value == null ? '—' : `${Math.round(value)}°`);

export function PrinterCard({ printer, user }: { printer: Printer; user: User | null }) {
  const element = useRef<HTMLElement>(null),
    [busy, setBusy] = useState(''),
    [error, setError] = useState(''),
    [recording, setRecording] = useState(() => window.PrinterDashboard.recording(printer.id));
  useEffect(() => {
    const el = element.current;
    if (el) window.PrinterDashboard.attach(printer.id, el);
    return () => {
      if (el) window.PrinterDashboard.detach(printer.id, el);
    };
  }, [printer.id]);
  useEffect(() => {
    const update = () => setRecording(window.PrinterDashboard.recording(printer.id));
    window.addEventListener('hub:timelapses', update);
    update();
    return () => window.removeEventListener('hub:timelapses', update);
  }, [printer.id]);
  async function run(action: string, body: object = {}) {
    setBusy(action);
    setError('');
    try {
      await api(`/api/printers/${encodeURIComponent(printer.id)}/${action}`, 'POST', body);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy('');
    }
  }
  const job = printer.job,
    state = printer.status,
    caps = printer.capabilities || {},
    online = printer.online,
    preparing = state === 'preparing';
  const remaining = active.includes(state)
    ? duration(job?.remaining)
    : preparing && job?.estimate
      ? `~${duration(job.estimate)}`
      : '—';
  const stage = [
    job?.stage || i18n.t('Getting ready'),
    job?.estimate && i18n.t('Est. print time {{time}}', { time: duration(job.estimate) }),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <Card ref={element} className={`card${online ? '' : ' offline'}`} data-s={state}>
      {/* app.js keeps its own classes on this element, so className must never change. */}
      <div className="cam" data-rec={recording || undefined}>
        <CameraEmpty onReload={() => window.PrinterDashboard.reloadCamera(printer.id)} />
        <FullscreenButton onClick={() => window.PrinterDashboard.fullscreen(printer.id)} />
        <CameraOverlay printer={printer} />
      </div>
      <div className="body">
        <div className="head">
          <div>
            <h2 className="name">{printer.name}</h2>
            <p className="model">{[printer.model, printer.host].filter(Boolean).join(' · ') || printer.type}</p>
          </div>
          <span className="pill" data-s={state}>
            {i18n.t(labels[state] || state)}
          </span>
        </div>
        {job ? (
          <div className="job">
            <div className="job-head">
              {job.thumb && (
                <img
                  className="job-thumb"
                  alt=""
                  src={`/api/printers/${encodeURIComponent(printer.id)}/thumb?f=${encodeURIComponent(job.file || '')}`}
                  onError={(event) => {
                    event.currentTarget.hidden = true;
                  }}
                />
              )}
              <div className="job-title">
                <p className="file" title={job.file || ''}>
                  {preparing
                    ? i18n.t('Preparing {{file}}', { file: job.file || i18n.t('print') })
                    : job.file || i18n.t('Untitled')}
                </p>
                {preparing && <p className="stage">{stage}</p>}
              </div>
            </div>
            <div className="bar">
              <div className="fill" style={{ width: `${Math.min(100, job.progress || 0)}%` }} />
            </div>
            <div className="stats">
              <div>
                <span className="k">{i18n.t('Progress')}</span>
                <span className="v pct">{(job.progress || 0).toFixed(job.progress && job.progress % 1 ? 1 : 0)}%</span>
              </div>
              <div>
                <span className="k">{i18n.t('Layer')}</span>
                <span className="v layer">{job.totalLayers ? `${job.layer} / ${job.totalLayers}` : '—'}</span>
              </div>
              <div>
                <span className="k">{i18n.t('Elapsed')}</span>
                <span className="v elapsed">{duration(job.elapsed)}</span>
              </div>
              <div>
                <span className="k">{i18n.t('Remaining')}</span>
                <span className="v remaining">{remaining}</span>
              </div>
            </div>
          </div>
        ) : (
          <p className="nojob">{online ? i18n.t('No active job') : i18n.t('Waiting for printer…')}</p>
        )}
        <div className="card-footer">
          {online && !!Object.keys(printer.temps || {}).length && (
            <div className="temps">
              {Object.entries(printer.temps || {}).map(([key, temp]) => (
                <div className="temp" key={key}>
                  <span className="k">{key[0].toUpperCase() + key.slice(1)}</span>
                  <span className="v">
                    {degree(temp.cur)}
                    {temp.target ? (
                      <>
                        {' '}
                        <small>/ {degree(temp.target)}</small>
                      </>
                    ) : null}
                  </span>
                </div>
              ))}
            </div>
          )}
          {(printer.error || error) && <p className="err">{printer.error || error}</p>}
          <div className="actions">
            {online && can(user, 'print:control') && caps.pause && ['printing', 'heating'].includes(state) && (
              <Button className="act-pause" disabled={!!busy} onClick={() => void run('pause')}>
                {i18n.t('Pause')}
              </Button>
            )}
            {online && can(user, 'print:control') && caps.resume && state === 'paused' && (
              <Button variant="primary" className="act-resume" disabled={!!busy} onClick={() => void run('resume')}>
                {i18n.t('Resume')}
              </Button>
            )}
            {online &&
              mayStop(user, printer) &&
              caps.cancel &&
              ['preparing', 'printing', 'heating', 'pausing', 'paused'].includes(state) && (
                <Button
                  variant="danger"
                  className="act-cancel"
                  disabled={!!busy}
                  onClick={() =>
                    window.PrinterDashboard.confirmCancel(printer.id, () => void run('cancel', { job: printer.ownJob }))
                  }
                >
                  {i18n.t('Cancel')}
                </Button>
              )}
            {online && can(user, 'print:control') && state === 'completed' && (
              <Button
                className="act-clear"
                title={i18n.t('The plate is clear: mark the printer ready for the next print')}
                disabled={!!busy}
                onClick={() => void run('clear')}
              >
                {i18n.t('Clear')}
              </Button>
            )}
            {online && can(user, 'print:start') && caps.files && ['idle', 'completed'].includes(state) && (
              <Button
                variant="primary"
                className="act-print"
                onClick={() => window.PrinterDashboard.openFiles(printer.id)}
              >
                {i18n.t('Start print…')}
              </Button>
            )}
            {online && caps.light && printer.light != null && (
              <button
                className="switch act-light"
                type="button"
                role="switch"
                aria-checked={!!printer.light}
                tabIndex={can(user, 'printers:light') ? 0 : -1}
                title={
                  printer.light
                    ? i18n.t('Light is on. Click to turn it off.')
                    : i18n.t('Light is off. Click to turn it on.')
                }
                disabled={!!busy || !can(user, 'printers:light')}
                onClick={() => void run('light', { on: !printer.light })}
              >
                <span className="switch-track" aria-hidden="true" />
                {i18n.t('Light')}
              </button>
            )}
            <a className="btn ghost act-controls" href={`#control/${encodeURIComponent(printer.id)}`}>
              {i18n.t('Controls')}
            </a>
          </div>
          <PowerControls printer={printer} user={user} />
        </div>
      </div>
    </Card>
  );
}

export function PrintersPage() {
  const [items, setItems] = useState<Printer[]>(() => window.PrinterDashboard.list());
  useEffect(() => {
    const update = (event: Event) => setItems((event as CustomEvent<Printer[]>).detail);
    window.addEventListener('hub:printers', update);
    setItems(window.PrinterDashboard.list());
    return () => window.removeEventListener('hub:printers', update);
  }, []);
  const user = currentUser();
  if (!items.length)
    return (
      <div className="grid-empty">
        {can(user, 'printers:manage') ? (
          <>
            <h2>{i18n.t('Connect your first printer')}</h2>
            <p>
              {i18n.t(
                'Printer Hub works with Klipper (Moonraker), OctoPrint, Prusa (PrusaLink), FlashForge Adventurer 5M and Anycubic Kobra X printers on your network.'
              )}
            </p>
            <a className="btn primary" href="#settings/add">
              {i18n.t('Add a printer')}
            </a>
          </>
        ) : (
          <>
            <h2>{i18n.t('No printers yet')}</h2>
            <p>{i18n.t('No printer has been added or shared with you.')}</p>
          </>
        )}
      </div>
    );
  return (
    <>
      {items.map((printer) => (
        <PrinterCard key={printer.id} printer={printer} user={user} />
      ))}
    </>
  );
}

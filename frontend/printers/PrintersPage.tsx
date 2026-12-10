import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Card } from '../components/Card';
import { FullscreenButton } from '../components/FullscreenButton';

interface Printer {
  id: string;
  name: string;
  model?: string;
  host?: string;
  type: string;
  status: string;
  online: boolean;
  error?: string;
  camera?: string;
  light?: boolean;
  capabilities?: Record<string, boolean>;
  temps?: Record<string, { cur?: number; target?: number }>;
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

export function PrinterCard({ printer, readOnly }: { printer: Printer; readOnly: boolean }) {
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
  const stage = [job?.stage || 'Getting ready', job?.estimate && `Est. print time ${duration(job.estimate)}`]
    .filter(Boolean)
    .join(' · ');
  return (
    <Card ref={element} className={`card${online ? '' : ' offline'}`} data-s={state}>
      <div className={`cam${recording ? ' rec' : ''}`}>
        <div className="cam-empty">No camera</div>
        <FullscreenButton onClick={() => window.PrinterDashboard.fullscreen(printer.id)} />
      </div>
      <div className="body">
        <div className="head">
          <div>
            <h2 className="name">{printer.name}</h2>
            <p className="model">{[printer.model, printer.host].filter(Boolean).join(' · ') || printer.type}</p>
          </div>
          <span className="pill" data-s={state}>
            {labels[state] || state}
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
                  {preparing ? `Preparing ${job.file || 'print'}` : job.file || 'Untitled'}
                </p>
                {preparing && <p className="stage">{stage}</p>}
              </div>
            </div>
            <div className="bar">
              <div className="fill" style={{ width: `${Math.min(100, job.progress || 0)}%` }} />
            </div>
            <div className="stats">
              <div>
                <span className="k">Progress</span>
                <span className="v pct">{(job.progress || 0).toFixed(job.progress && job.progress % 1 ? 1 : 0)}%</span>
              </div>
              <div>
                <span className="k">Layer</span>
                <span className="v layer">{job.totalLayers ? `${job.layer} / ${job.totalLayers}` : '—'}</span>
              </div>
              <div>
                <span className="k">Elapsed</span>
                <span className="v elapsed">{duration(job.elapsed)}</span>
              </div>
              <div>
                <span className="k">Remaining</span>
                <span className="v remaining">{remaining}</span>
              </div>
            </div>
          </div>
        ) : (
          <p className="nojob">{online ? 'No active job' : 'Waiting for printer…'}</p>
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
            {online && caps.pause && ['printing', 'heating'].includes(state) && (
              <Button className="act-pause" disabled={!!busy} onClick={() => void run('pause')}>
                Pause
              </Button>
            )}
            {online && caps.resume && state === 'paused' && (
              <Button variant="primary" className="act-resume" disabled={!!busy} onClick={() => void run('resume')}>
                Resume
              </Button>
            )}
            {online && caps.cancel && ['preparing', 'printing', 'heating', 'pausing', 'paused'].includes(state) && (
              <Button
                variant="danger"
                className="act-cancel"
                disabled={!!busy}
                onClick={() => window.PrinterDashboard.confirmCancel(printer.id, () => void run('cancel'))}
              >
                Cancel
              </Button>
            )}
            {online && state === 'completed' && (
              <Button
                className="act-clear"
                title="The plate is clear: mark the printer ready for the next print"
                disabled={!!busy}
                onClick={() => void run('clear')}
              >
                Clear
              </Button>
            )}
            {online && caps.files && ['idle', 'completed'].includes(state) && (
              <Button
                variant="primary"
                className="act-print"
                onClick={() => window.PrinterDashboard.openFiles(printer.id)}
              >
                Start print…
              </Button>
            )}
            {online && caps.light && printer.light != null && (
              <button
                className="switch act-light"
                type="button"
                role="switch"
                aria-checked={!!printer.light}
                tabIndex={readOnly ? -1 : 0}
                title={printer.light ? 'Light is on. Click to turn it off.' : 'Light is off. Click to turn it on.'}
                disabled={!!busy}
                onClick={() => void run('light', { on: !printer.light })}
              >
                <span className="switch-track" aria-hidden="true" />
                Light
              </button>
            )}
            <a className="btn ghost act-controls" href={`#control/${encodeURIComponent(printer.id)}`}>
              Controls
            </a>
          </div>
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
  const role = document.body.dataset.role || '',
    readOnly = ['viewer', 'member'].includes(role);
  if (!items.length)
    return (
      <div className="grid-empty">
        {role === 'admin' ? (
          <>
            <h2>Connect your first printer</h2>
            <p>
              Printer Hub works with Klipper (Moonraker), OctoPrint, Prusa (PrusaLink), FlashForge Adventurer 5M and
              Anycubic Kobra X printers on your network.
            </p>
            <a className="btn primary" href="#settings/add">
              Add a printer
            </a>
          </>
        ) : (
          <>
            <h2>No printers yet</h2>
            <p>An admin needs to add printers in Settings.</p>
          </>
        )}
      </div>
    );
  return (
    <>
      {items.map((printer) => (
        <PrinterCard key={printer.id} printer={printer} readOnly={readOnly} />
      ))}
    </>
  );
}

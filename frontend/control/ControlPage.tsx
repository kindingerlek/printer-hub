import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { UploadProgress } from '../components/UploadProgress';
import type { UploadProgressState } from '../components/UploadProgress';
import { MotionPanel } from './MotionPanel';
import { ThermalPanel } from './ThermalPanel';
import { FilamentPanel } from './FilamentPanel';
import { CameraPanel } from './CameraPanel';
import { busyStatuses, duration } from './types';
import type { ControlPrinter, Send, Spool } from './types';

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
function ControlView({
  printer,
  printers,
  spools,
}: {
  printer: ControlPrinter;
  printers: ControlPrinter[];
  spools: Spool[];
}) {
  const root = useRef<HTMLDivElement>(null),
    [progress, setProgress] = useState<UploadProgressState>(null),
    [uploadMode, setUploadMode] = useState<'upload' | 'print'>('upload'),
    [uploading, setUploading] = useState(false),
    [over, setOver] = useState(false),
    [message, setMessage] = useState(''),
    [bad, setBad] = useState(false),
    [lightBusy, setLightBusy] = useState(false);
  const readOnly = ['viewer', 'member'].includes(document.body.dataset.role || ''),
    ctl = printer.capabilities?.control || {},
    job = printer.job,
    status = printer.status,
    busy = busyStatuses.includes(status),
    prep = status === 'preparing' && job,
    remaining = job && busy ? job.remaining || (prep ? job.estimate : null) : null,
    approximate = prep && !job?.remaining ? '~' : '';
  useEffect(() => {
    const el = root.current;
    if (el) window.ControlBridge.attach(el, printer.id);
    return () => {
      if (el) window.ControlBridge.detach(el);
    };
  }, [printer.id]);
  const run = async (path: string, body: object = {}, label?: string) => {
    try {
      setBad(false);
      setMessage('');
      await api(`/api/printers/${encodeURIComponent(printer.id)}/${path}`, 'POST', body);
      if (label) setMessage(label);
    } catch (err) {
      setBad(true);
      setMessage((err as Error).message);
    }
  };
  const send: Send = (body, label) => run('control', body, label);
  const upload = async (file?: File) => {
    if (!file || readOnly || uploading) return;
    setUploading(true);
    try {
      await window.PrinterFilesBridge.uploadToPrinter(file, printer.id, {
        print: uploadMode === 'print',
        onProgress: setProgress,
      });
    } finally {
      setUploading(false);
    }
  };
  return (
    <div ref={root} className="ctl-react" data-s={status}>
      <div className="ctl-top">
        <aside className="panel ctl-files">
          <label className="ctl-pick-label">
            Printer{' '}
            <select
              id="ctl-printer"
              value={printer.id}
              onChange={(event) => {
                location.hash = `#control/${encodeURIComponent(event.target.value)}`;
              }}
            >
              {printers.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <div className="seg seg-full" role="radiogroup" aria-label="Upload mode">
            {(['upload', 'print'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                aria-checked={uploadMode === mode}
                onClick={() => setUploadMode(mode)}
              >
                {mode === 'upload' ? 'Upload only' : 'Upload & print'}
              </button>
            ))}
          </div>
          <label
            className={`dropzone small${over ? ' over' : ''}`}
            id="ctl-drop"
            onDragOver={(event) => {
              event.preventDefault();
              setOver(true);
            }}
            onDragLeave={(event) => {
              event.preventDefault();
              setOver(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setOver(false);
              void upload(event.dataTransfer.files[0]);
            }}
          >
            <input
              type="file"
              accept=".gcode,.gx,.3mf,.bgcode,.stl,.obj,.step,.stp,.amf"
              hidden
              disabled={uploading || readOnly}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                void upload(file);
              }}
            />
            <strong>Drop a file</strong> or click to choose
            <span className="dlg-hint">.gcode, .3mf, .bgcode, or a model to slice</span>
          </label>
          <UploadProgress id="ctl-progress" value={progress} />
          <Button id="ctl-browse" onClick={() => window.PrinterDashboard.openFiles(printer.id)}>
            Browse printer files…
          </Button>
          <a className="btn ghost" href="#library">
            Open library
          </a>
        </aside>
        <CameraPanel printer={printer} />
        <aside className="panel ctl-status">
          <div className="head">
            <h2 className="name">{printer.name}</h2>
            <span className="pill" data-s={status}>
              {labels[status] || status}
            </span>
          </div>
          <div className="job-head">
            {job?.thumb && (
              <img
                className="job-thumb"
                alt=""
                src={`/api/printers/${encodeURIComponent(printer.id)}/thumb?f=${encodeURIComponent(job.file || '')}`}
              />
            )}
            <div className="job-title">
              <p className="file" title={job?.file || ''}>
                {prep
                  ? `Preparing ${job?.file || 'print'}`
                  : job?.file || (printer.online ? 'No active job' : 'Printer offline')}
              </p>
              {prep && (
                <p className="stage">
                  {[job?.stage || 'Getting ready', job?.estimate && `Est. print time ${duration(job.estimate)}`]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </div>
          </div>
          <div className="bar">
            <div className="fill" style={{ width: `${Math.min(100, job?.progress || 0)}%` }} />
          </div>
          <dl className="ctl-facts">
            <div>
              <dt>Progress</dt>
              <dd>{job ? `${(job.progress || 0).toFixed((job.progress || 0) % 1 ? 1 : 0)}%` : '—'}</dd>
            </div>
            <div>
              <dt>Layer</dt>
              <dd>{job?.totalLayers ? `${job.layer} / ${job.totalLayers}` : '—'}</dd>
            </div>
            <div>
              <dt>Remaining</dt>
              <dd>{remaining ? approximate + duration(remaining) : '—'}</dd>
            </div>
            <div>
              <dt>Finishes</dt>
              <dd>
                {remaining
                  ? approximate +
                    new Date(Date.now() + remaining * 1000).toLocaleString(undefined, {
                      weekday: 'short',
                      hour: 'numeric',
                      minute: '2-digit',
                    })
                  : '—'}
              </dd>
            </div>
          </dl>
          <div className="actions" id="ctl-actions">
            {printer.online && ['printing', 'heating'].includes(status) && (
              <Button disabled={readOnly} onClick={() => void run('pause')}>
                Pause
              </Button>
            )}
            {printer.online && status === 'paused' && (
              <Button variant="primary" disabled={readOnly} onClick={() => void run('resume')}>
                Resume
              </Button>
            )}
            {printer.online && ['preparing', 'printing', 'heating', 'pausing', 'paused'].includes(status) && (
              <Button
                variant="danger"
                disabled={readOnly}
                onClick={() => window.PrinterDashboard.confirmCancel(printer.id, () => void run('cancel'))}
              >
                Cancel
              </Button>
            )}
            {printer.online && status === 'completed' && (
              <Button
                disabled={readOnly}
                title="The plate is clear: mark the printer ready for the next print"
                onClick={() => void run('clear')}
              >
                Clear
              </Button>
            )}
            {printer.online && printer.capabilities?.light && printer.light != null && (
              <button
                className="switch"
                type="button"
                role="switch"
                aria-checked={!!printer.light}
                disabled={readOnly || lightBusy}
                title={printer.light ? 'Light is on. Click to turn it off.' : 'Light is off. Click to turn it on.'}
                onClick={async () => {
                  setLightBusy(true);
                  await run('light', { on: !printer.light });
                  setLightBusy(false);
                }}
              >
                <span className="switch-track" aria-hidden="true" />
                Light
              </button>
            )}
            {ctl.motorsOff && (
              <Button
                variant="ghost"
                disabled={readOnly || busy || !printer.online}
                title="Disable stepper motors"
                onClick={() => void send({ action: 'motorsOff' }, 'Motors off')}
              >
                Motors off
              </Button>
            )}
          </div>
          {printer.error && <p className="err">{printer.error}</p>}
          {message && (
            <p className={bad ? 'err' : 'dlg-hint'} role={bad ? 'alert' : 'status'}>
              {message}
            </p>
          )}
        </aside>
      </div>
      <div className="ctl-bottom">
        <MotionPanel printer={printer} send={send} readOnly={readOnly} />
        <ThermalPanel printer={printer} send={send} readOnly={readOnly} />
        <FilamentPanel printer={printer} spools={spools} readOnly={readOnly} refresh={() => void run('slots')} />
      </div>
    </div>
  );
}
export function ControlPage() {
  const idFromHash = () => {
    try {
      return decodeURIComponent(location.hash.split('/')[1] || '');
    } catch {
      return '';
    }
  };
  const [id, setId] = useState(idFromHash),
    [active, setActive] = useState(() => location.hash.startsWith('#control/')),
    [printers, setPrinters] = useState<ControlPrinter[]>(
      () => (window.PrinterDashboard?.list() as unknown as ControlPrinter[]) || []
    ),
    [spools, setSpools] = useState<Spool[]>(() => window.ControlBridge?.spools() || []);
  useEffect(() => {
    const route = () => {
      setActive(location.hash.startsWith('#control/'));
      setId(idFromHash());
    };
    const update = (event: Event) => setPrinters((event as CustomEvent<ControlPrinter[]>).detail);
    const updateSpools = () => setSpools(window.ControlBridge.spools());
    window.addEventListener('hashchange', route);
    window.addEventListener('hub:printers', update);
    window.addEventListener('hub:spools', updateSpools);
    setPrinters((window.PrinterDashboard?.list() as unknown as ControlPrinter[]) || []);
    setSpools(window.ControlBridge.spools());
    return () => {
      window.removeEventListener('hashchange', route);
      window.removeEventListener('hub:printers', update);
      window.removeEventListener('hub:spools', updateSpools);
    };
  }, []);
  const printer = printers.find((item) => item.id === id);
  return active && printer ? (
    <ControlView key={printer.id} printer={printer} printers={printers} spools={spools} />
  ) : null;
}

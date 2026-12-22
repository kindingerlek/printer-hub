import { FileDrop } from '../components/FileDrop';
import i18n from '../i18n';
import { SlidingThumb } from '../components/SlidingThumb';
import { currentUser, may, mayStop } from '../permissions';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { UploadProgress } from '../components/UploadProgress';
import type { UploadProgressState } from '../components/UploadProgress';
import { MotionPanel } from './MotionPanel';
import { ThermalPanel } from './ThermalPanel';
import { FilamentPanel } from './FilamentPanel';
import { PowerControls } from '../printers/PowerControls';
import { CameraPanel } from './CameraPanel';
import { ControlTabs, sectionId, tabId, usePhone } from './ControlTabs';
import type { ControlSection } from './ControlTabs';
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
  section,
  setSection,
}: {
  printer: ControlPrinter;
  printers: ControlPrinter[];
  spools: Spool[];
  section?: ControlSection;
  setSection: (id: ControlSection) => void;
}) {
  const root = useRef<HTMLDivElement>(null),
    [progress, setProgress] = useState<UploadProgressState>(null),
    [uploadMode, setUploadMode] = useState<'upload' | 'print'>('upload'),
    [uploading, setUploading] = useState(false),
    [message, setMessage] = useState(''),
    [bad, setBad] = useState(false),
    [lightBusy, setLightBusy] = useState(false),
    [unlocked, setUnlocked] = useState(false);
  const canUpload = may('print:start') && may('library:upload'),
    canControl = may('print:control'),
    canStop = mayStop(currentUser(), printer),
    ctl = printer.capabilities?.control || {},
    job = printer.job,
    status = printer.status,
    busy = busyStatuses.includes(status),
    locked = busy && !unlocked,
    prep = status === 'preparing' && job,
    remaining = job && busy ? job.remaining || (prep ? job.estimate : null) : null,
    approximate = prep && !job?.remaining ? '~' : '';
  useEffect(() => setUnlocked(false), [busy, job?.file, printer.online]);
  useEffect(() => {
    const panel = root.current;
    if (!unlocked || !panel) return;

    const timeoutMs = 60_000;
    let deadline = Date.now() + timeoutMs;
    let timer = window.setTimeout(() => setUnlocked(false), timeoutMs);
    const recordActivity = (event: Event) => {
      // Background tabs can deliver an expired timer after the next input.
      if (Date.now() >= deadline) {
        event.stopImmediatePropagation();
        if (event.cancelable) event.preventDefault();
        setUnlocked(false);
        return;
      }
      deadline = Date.now() + timeoutMs;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setUnlocked(false), timeoutMs);
    };
    const events = ['pointerdown', 'click', 'keydown', 'input', 'wheel'];
    for (const event of events) panel.addEventListener(event, recordActivity, true);
    return () => {
      window.clearTimeout(timer);
      for (const event of events) panel.removeEventListener(event, recordActivity, true);
    };
  }, [unlocked]);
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
    if (!file || !canUpload || uploading || (locked && uploadMode === 'print')) return;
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
  const phone = usePhone();
  // The same buttons and lock wherever they are drawn: with the status, or on a phone in a bar that stays in reach.
  const printBar =
    phone &&
    printer.online &&
    ((canControl && ['printing', 'heating', 'paused'].includes(status)) ||
      (canStop && ['preparing', 'printing', 'heating', 'pausing', 'paused'].includes(status)));
  const printActions = (
    <>
      {busy && printer.online && (canControl || canStop || may('printers:heat') || canUpload) && (
        <button
          className="switch"
          type="button"
          role="switch"
          aria-checked={unlocked}
          onClick={() => setUnlocked((value) => !value)}
        >
          <span className="switch-track" aria-hidden="true" />
          {i18n.t('Enable sensitive controls')}
        </button>
      )}
      {canControl && printer.online && ['printing', 'heating'].includes(status) && (
        <Button disabled={locked} onClick={() => void run('pause')}>
          {i18n.t('Pause')}
        </Button>
      )}
      {canControl && printer.online && status === 'paused' && (
        <Button disabled={locked} variant="primary" onClick={() => void run('resume')}>
          {i18n.t('Resume')}
        </Button>
      )}
      {canStop && printer.online && ['preparing', 'printing', 'heating', 'pausing', 'paused'].includes(status) && (
        <Button
          variant="danger"
          disabled={locked}
          onClick={() =>
            window.PrinterDashboard.confirmCancel(printer.id, () => void run('cancel', { job: printer.ownJob }))
          }
        >
          {i18n.t('Cancel')}
        </Button>
      )}
    </>
  );
  const notice = message && (
    <p className={bad ? 'err' : 'dlg-hint'} role={bad ? 'alert' : 'status'}>
      {message}
    </p>
  );
  const picker = (
    <select
      id="ctl-printer"
      aria-label={phone ? i18n.t('Printer') : undefined}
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
  );
  const files = (
    <aside className="panel ctl-files">
      {!phone && (
        <label className="ctl-pick-label">
          {i18n.t('Printer')} {picker}
        </label>
      )}
      {canUpload && (
        <>
          <div className="seg seg-full" role="radiogroup" aria-label={i18n.t('Upload mode')}>
            <SlidingThumb />
            {(['upload', 'print'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                role="radio"
                disabled={locked && mode === 'print'}
                aria-checked={uploadMode === mode}
                onClick={() => setUploadMode(mode)}
              >
                {mode === 'upload' ? i18n.t('Upload only') : i18n.t('Upload & print')}
              </button>
            ))}
          </div>
          <FileDrop
            id="ctl-drop"
            hint={i18n.t('.gcode, .3mf, .bgcode, or a model to slice')}
            accept=".gcode,.gx,.3mf,.bgcode,.stl,.obj,.step,.stp,.amf"
            disabled={uploading || (locked && uploadMode === 'print')}
            onChange={(file) => {
              if (file) void upload(file);
            }}
          />
          <UploadProgress id="ctl-progress" value={progress} />
        </>
      )}
      {may('printers:files') && (
        <Button id="ctl-browse" onClick={() => window.PrinterDashboard.openFiles(printer.id)}>
          {i18n.t('Browse printer files…')}
        </Button>
      )}
      {may('library:view') && (
        <a className="btn ghost" href="#library">
          {i18n.t('Open library')}
        </a>
      )}
    </aside>
  );
  const sections: { id: ControlSection; label: string }[] = [];
  if (may('printers:move') && ctl.jog) sections.push({ id: 'move', label: i18n.t('Move') });
  if (ctl.temps?.length || ctl.fans?.length || printer.speed || printer.temps?.chamber)
    sections.push({ id: 'temperature', label: i18n.t('Temperature') });
  if (may('spools:view')) sections.push({ id: 'filament', label: i18n.t('Filament') });
  if (canUpload || may('printers:files') || may('library:view')) sections.push({ id: 'files', label: i18n.t('Files') });
  const current = sections.some(({ id }) => id === section) ? section : sections[0]?.id;
  // Every section stays mounted, so what was typed is still there after changing tabs.
  const sectionProps = (id: ControlSection) => ({
    className: 'ctl-section',
    // Turning a tablet or phone keeps open the section in use.
    onFocusCapture: () => setSection(id),
    ...(phone && {
      id: sectionId(id),
      hidden: id !== current,
      ...(sections.length > 1 && { role: 'tabpanel', 'aria-labelledby': tabId(id) }),
    }),
  });
  return (
    <div ref={root} className={`ctl-react${phone ? ' phone' : ''}`} data-s={status}>
      <div className="ctl-top">
        {!phone && files}
        <CameraPanel printer={printer} />
        <aside className="panel ctl-status">
          <div className="head">
            {phone && printers.length > 1 ? (
              <>
                <h2 className="visually-hidden">{printer.name}</h2>
                {picker}
              </>
            ) : (
              <h2 className="name">{printer.name}</h2>
            )}
            <span className="pill" data-s={status}>
              {i18n.t(labels[status] || status)}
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
                  ? i18n.t('Preparing {{file}}', { file: job?.file || i18n.t('print') })
                  : job?.file || (printer.online ? i18n.t('No active job') : i18n.t('Printer offline'))}
              </p>
              {prep && (
                <p className="stage">
                  {[
                    job?.stage || i18n.t('Getting ready'),
                    job?.estimate && i18n.t('Est. print time {{time}}', { time: duration(job.estimate) }),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
              )}
            </div>
          </div>
          {(!phone || job) && (
            <>
              <div className="bar">
                <div className="fill" style={{ width: `${Math.min(100, job?.progress || 0)}%` }} />
              </div>
              <dl className="ctl-facts">
                <div>
                  <dt>{i18n.t('Progress')}</dt>
                  <dd>{job ? `${(job.progress || 0).toFixed((job.progress || 0) % 1 ? 1 : 0)}%` : '—'}</dd>
                </div>
                <div>
                  <dt>{i18n.t('Layer')}</dt>
                  <dd>{job?.totalLayers ? `${job.layer} / ${job.totalLayers}` : '—'}</dd>
                </div>
                <div>
                  <dt>{i18n.t('Remaining')}</dt>
                  <dd>{remaining ? approximate + duration(remaining) : '—'}</dd>
                </div>
                <div>
                  <dt>{i18n.t('Finishes')}</dt>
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
            </>
          )}
          <div className="actions" id="ctl-actions">
            {!printBar && printActions}
            {canControl && printer.online && status === 'completed' && (
              <Button
                title={i18n.t('The plate is clear: mark the printer ready for the next print')}
                onClick={() => void run('clear')}
              >
                {i18n.t('Clear')}
              </Button>
            )}
            {printer.online && printer.capabilities?.light && printer.light != null && (
              <button
                className="switch"
                type="button"
                role="switch"
                aria-checked={!!printer.light}
                disabled={!may('printers:light') || lightBusy}
                title={
                  printer.light
                    ? i18n.t('Light is on. Click to turn it off.')
                    : i18n.t('Light is off. Click to turn it on.')
                }
                onClick={async () => {
                  setLightBusy(true);
                  await run('light', { on: !printer.light });
                  setLightBusy(false);
                }}
              >
                <span className="switch-track" aria-hidden="true" />
                {i18n.t('Light')}
              </button>
            )}
            {ctl.motorsOff && may('printers:move') && (
              <Button
                variant="ghost"
                disabled={busy || !printer.online}
                title={i18n.t('Disable stepper motors')}
                onClick={() => void send({ action: 'motorsOff' }, i18n.t('Motors off'))}
              >
                {i18n.t('Motors off')}
              </Button>
            )}
          </div>
          <PowerControls printer={printer} user={currentUser()} />
          {printer.error && <p className="err">{printer.error}</p>}
          {!printBar && notice}
        </aside>
      </div>
      {phone && sections.length > 1 && <ControlTabs sections={sections} current={current} onSelect={setSection} />}
      <div className="ctl-bottom">
        {may('printers:move') && (
          <div {...sectionProps('move')}>
            <MotionPanel printer={printer} send={send} readOnly={false} />
          </div>
        )}
        <div {...sectionProps('temperature')}>
          <ThermalPanel
            printer={printer}
            send={send}
            readOnly={!may('printers:heat')}
            locked={locked}
            speedReadOnly={!canControl}
          />
        </div>
        {may('spools:view') && (
          <div {...sectionProps('filament')}>
            <FilamentPanel
              printer={printer}
              spools={spools}
              readOnly={!may('spools:manage')}
              refresh={() => void run('slots')}
            />
          </div>
        )}
        {phone && <div {...sectionProps('files')}>{files}</div>}
      </div>
      {printBar && (
        <div className="ctl-printbar" role="group" aria-label={i18n.t('Print controls')}>
          {notice}
          <div className="actions">{printActions}</div>
        </div>
      )}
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
  // A link to a spool, as in notifications, needs its section open to show it.
  const linkedSection = () => (location.hash.split('/')[2] === 'spool' ? 'filament' : undefined);
  const [id, setId] = useState(idFromHash),
    [section, setSection] = useState<ControlSection | undefined>(linkedSection),
    [active, setActive] = useState(() => location.hash.startsWith('#control/')),
    [printers, setPrinters] = useState<ControlPrinter[]>(
      () => (window.PrinterDashboard?.list() as unknown as ControlPrinter[]) || []
    ),
    [spools, setSpools] = useState<Spool[]>(() => window.ControlBridge?.spools() || []);
  useEffect(() => {
    const route = () => {
      setActive(location.hash.startsWith('#control/'));
      setId(idFromHash());
      setSection((open) => linkedSection() || open);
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
    <ControlView
      key={printer.id}
      printer={printer}
      printers={printers}
      spools={spools}
      section={section}
      setSection={setSection}
    />
  ) : null;
}

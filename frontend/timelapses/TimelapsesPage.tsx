import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { may } from '../permissions';
import { Button } from '../components/Button';
import { askConfirm } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { Panel } from '../components/Panel';

interface Timelapse {
  id: string;
  file: string;
  status: string;
  printerName: string;
  startedAt: number;
  seconds?: number;
  size?: number;
  outcome?: string;
  frames?: number;
  error?: string;
}
interface NativePrinter {
  printerId: string;
  printerName: string;
  items: { name: string; date?: number; size?: number }[];
}
interface Storage {
  timelapses: { count: number; bytes: number };
  disk?: { free: number };
}
const bytes = (n: number) =>
  n >= 1073741824
    ? `${(n / 1073741824).toFixed(1)} GB`
    : n >= 1048576
      ? `${(n / 1048576).toFixed(1)} MB`
      : `${Math.max(1, Math.round(n / 1024))} KB`;
const when = (value?: number) =>
  value ? new Date(value).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : '';
const status: Record<string, string> = { recording: 'Recording', encoding: 'Making video', failed: 'Failed' };

function TimelapseCard({
  item,
  play,
  refresh,
  error,
}: {
  item: Timelapse;
  play: (title: string, url: string, download: string) => void;
  refresh: () => void;
  error: (text: string) => void;
}) {
  const [poster, setPoster] = useState(true);
  const ready = item.status === 'ready',
    url = `/api/timelapses/${encodeURIComponent(item.id)}/video`;
  const meta = [
    item.printerName,
    when(item.startedAt),
    item.seconds && `${Math.round(item.seconds)} s`,
    item.size && bytes(item.size),
    item.outcome && item.outcome !== 'completed' && i18n.t('print {{outcome}}', { outcome: i18n.t(item.outcome) }),
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <article className={`tl-card${ready ? '' : ` is-${item.status}`}`}>
      <button
        type="button"
        className="tl-media"
        disabled={!ready}
        title={ready ? i18n.t('Play') : ''}
        onClick={() => play(item.file, url, `${url}?download`)}
      >
        {ready && poster ? (
          <img
            src={`/api/timelapses/${encodeURIComponent(item.id)}/poster`}
            alt=""
            loading="lazy"
            onError={() => setPoster(false)}
          />
        ) : (
          <span className="tl-wait">{ready ? '▶' : i18n.t(status[item.status] || item.status)}</span>
        )}
      </button>
      <div className="tl-info">
        <strong className="tl-file" title={item.file}>
          {item.file}
        </strong>
        <span className="tl-meta">{meta}</span>
        {item.status === 'recording' && (
          <span className="tl-live">
            {i18n.t('● Recording')}
            {item.frames ? i18n.t(' · {{count}} frames', { count: item.frames }) : ''}
          </span>
        )}
        {item.error && !ready && <span className="tl-error">{item.error}</span>}
        <div className="tl-actions">
          {ready && (
            <a className="btn small ghost" href={`${url}?download`}>
              {i18n.t('Download')}
            </a>
          )}
          {may('timelapses:manage') && item.status !== 'recording' && (
            <Button
              size="small"
              variant="ghost"
              className="danger tl-del"
              onClick={async () => {
                if (
                  !(await askConfirm({
                    message: i18n.t('Delete the timelapse of {{file}}?', { file: item.file }),
                    action: i18n.t('Delete'),
                    danger: true,
                  }))
                )
                  return;
                try {
                  await api(`/api/timelapses/${encodeURIComponent(item.id)}`, 'DELETE');
                  refresh();
                } catch (e) {
                  error((e as Error).message);
                }
              }}
            >
              {i18n.t('Delete')}
            </Button>
          )}
        </div>
      </div>
    </article>
  );
}

export function TimelapsesPage() {
  const [items, setItems] = useState<Timelapse[]>([]),
    [printers, setPrinters] = useState<NativePrinter[]>([]),
    [storage, setStorage] = useState<Storage | null>(null);
  const [message, setMessage] = useState(''),
    [video, setVideo] = useState<{ title: string; url: string; download: string } | null>(null),
    [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);
  const play = (title: string, url: string, download: string) => setVideo({ title, url, download });
  useEffect(() => {
    let active = true;
    api<Timelapse[]>('/api/timelapses')
      .then((list) => {
        if (active) setItems(list);
      })
      .catch((e: Error) => {
        if (active) setMessage(e.message);
      });
    api<NativePrinter[]>('/api/timelapses/printers')
      .then((list) => {
        if (active) setPrinters(list);
      })
      .catch(() => {
        if (active) setPrinters([]);
      });
    api<Storage>('/api/storage')
      .then((result) => {
        if (active) setStorage(result);
      })
      .catch(() => {
        if (active) setStorage(null);
      });
    const update = (event: Event) => {
      setItems((event as CustomEvent<Timelapse[]>).detail);
      refresh();
    };
    window.addEventListener('hub:timelapses', update);
    return () => {
      active = false;
      window.removeEventListener('hub:timelapses', update);
    };
  }, [revision]);
  return (
    <>
      <div>
        <h2 className="page-h">{i18n.t('Timelapses')}</h2>
        <p className="dlg-hint">
          {i18n.t(
            "Recorded from each printer's camera and cropped like the camera. How often it takes a frame, how long the video is, and whether to record at all are set per printer in"
          )}{' '}
          <a href="#settings">{i18n.t('Settings')}</a>.
        </p>
        {items.length > 0 && storage && (
          <p className="storage-line">
            {storage.timelapses.count} {i18n.t('timelapse')}
            {storage.timelapses.count === 1 ? '' : 's'} · {bytes(storage.timelapses.bytes)} {i18n.t('on disk')}
            {storage.disk && i18n.t(' · {{size}} free', { size: bytes(storage.disk.free) })}
          </p>
        )}
      </div>
      {message && (
        <p role="alert" className="err">
          {message}
        </p>
      )}
      <div className="tl-grid">
        {items.map((item) => (
          <TimelapseCard key={item.id} item={item} play={play} refresh={refresh} error={setMessage} />
        ))}
      </div>
      {!items.length && (
        <p className="tl-empty">
          {i18n.t(
            "No timelapses yet. They're made automatically for printers with a camera: start a print and it'll appear here when it finishes."
          )}
        </p>
      )}
      {printers.length > 0 && (
        <Panel>
          <Panel.Header>
            <Panel.Title>{i18n.t('On your printers')}</Panel.Title>
          </Panel.Header>
          <Panel.Description>
            {i18n.t('Timelapses stored on Klipper (moonraker-timelapse) and OctoPrint printers.')}
          </Panel.Description>
          <ul className="tl-native">
            {printers.flatMap((printer) =>
              printer.items.map((item) => {
                const url = `/api/printers/${encodeURIComponent(printer.printerId)}/timelapse?name=${encodeURIComponent(item.name)}`;
                return (
                  <li key={`${printer.printerId}:${item.name}`}>
                    <div className="tl-info">
                      <strong>{item.name}</strong>
                      <span className="tl-meta">
                        {[printer.printerName, when(item.date), item.size && bytes(item.size)]
                          .filter(Boolean)
                          .join(' · ')}
                      </span>
                    </div>
                    <div className="tl-actions">
                      <Button size="small" onClick={() => play(item.name, url, url)}>
                        {i18n.t('Play')}
                      </Button>
                      <a className="btn small ghost" href={url} download={item.name.split('/').pop()}>
                        {i18n.t('Download')}
                      </a>
                    </div>
                  </li>
                );
              })
            )}
          </ul>
        </Panel>
      )}
      {video && (
        <Modal className="video-dlg" titleId="timelapse-title" onClose={() => setVideo(null)}>
          <Modal.Body>
            <h3 id="timelapse-title">{video.title}</h3>
            <video controls playsInline autoPlay src={video.url} />
            <Modal.Actions>
              <a className="btn ghost" href={video.download} download>
                {i18n.t('Download')}
              </a>
              <Button variant="primary" onClick={() => setVideo(null)}>
                {i18n.t('Close')}
              </Button>
            </Modal.Actions>
          </Modal.Body>
        </Modal>
      )}
    </>
  );
}

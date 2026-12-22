import { Person } from '../components/Avatar';
import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { may } from '../permissions';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { UploadProgress } from '../components/UploadProgress';
import type { UploadProgressState } from '../components/UploadProgress';
import { bytes, extensions } from './types';
import type { LibraryItem, LibraryVersion } from './types';

const date = (time: number) => new Date(time).toLocaleDateString(i18n.language, { dateStyle: 'medium' });

export function VersionEntry({
  item,
  version,
  busy,
  restore,
  pin,
  request,
}: {
  item: LibraryItem;
  version: LibraryVersion;
  busy: boolean;
  restore: (version: number) => void;
  pin: (version: number, pinned: boolean) => void;
  request?: (version: number) => void;
}) {
  const url = `/api/library/${encodeURIComponent(item.id)}/versions/${version.version}`;
  return (
    <li className="lib-version" data-removed={version.removedAt ? 'true' : undefined}>
      {version.thumb ? (
        <img className="lib-thumb" src={`${url}/thumb`} alt="" loading="lazy" />
      ) : (
        <span className="lib-thumb empty">{/\.([^.]+)$/.exec(version.name)?.[1]?.toUpperCase()}</span>
      )}
      <div className="lib-version-text">
        <p>
          <strong>{i18n.t('Version {{number}}', { number: version.version })}</strong>
          {version.current && <span className="pill tag">{i18n.t('Current')}</span>}
          {version.pinned && <span className="pill tag">{i18n.t('Pinned')}</span>}
        </p>
        {version.message && <p className="lib-version-message">{version.message}</p>}
        {version.restoredFrom && (
          <p className="lib-version-message">
            {i18n.t('Restored from version {{number}}', { number: version.restoredFrom })}
          </p>
        )}
        <p className="lib-sub" title={`SHA-256 ${version.sha256}`}>
          {date(version.at)} ·{' '}
          {version.by && (
            <>
              <Person name={version.by} id={version.byId} /> ·{' '}
            </>
          )}
          {version.name} · {bytes(version.size)}
        </p>
        {version.removedAt ? (
          <p className="lib-sub">{i18n.t('File removed on {{date}}', { date: date(version.removedAt) })}</p>
        ) : (
          version.expiresAt && (
            <p className="lib-sub">
              {i18n.t('File kept until {{date}}, unless pinned', { date: date(version.expiresAt) })}
            </p>
          )
        )}
        {version.prints.map((print) => (
          <p className="lib-sub" key={print.id}>
            ↳ {print.name}
            {print.removedAt && ` · ${i18n.t('File removed on {{date}}', { date: date(print.removedAt) })}`}
          </p>
        ))}
      </div>
      {!version.removedAt && (
        <div className="row-actions">
          {request && (
            <Button size="small" variant="ghost" disabled={busy} onClick={() => request(version.version)}>
              {i18n.t('Request print…')}
            </Button>
          )}
          {!version.current && item.can?.addVersion && (
            <Button size="small" variant="ghost" disabled={busy} onClick={() => restore(version.version)}>
              {i18n.t('Restore')}
            </Button>
          )}
          {item.can?.edit && (
            <Button
              size="small"
              variant="ghost"
              disabled={busy}
              aria-pressed={version.pinned}
              onClick={() => pin(version.version, !version.pinned)}
            >
              {i18n.t(version.pinned ? 'Unpin' : 'Pin')}
            </Button>
          )}
          <a
            className="btn small ghost icon"
            title={i18n.t('Download')}
            aria-label={i18n.t('Download version {{number}}', { number: version.version })}
            href={`${url}/download`}
          >
            ⤓
          </a>
        </div>
      )}
    </li>
  );
}

export function VersionsDialog({
  item,
  close,
  request,
}: {
  item: LibraryItem;
  close: () => void;
  request: (version: number) => void;
}) {
  const [versions, setVersions] = useState<LibraryVersion[]>([]),
    [file, setFile] = useState<File | null>(null),
    [message, setMessage] = useState(''),
    [progress, setProgress] = useState<UploadProgressState>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0);
  const base = `/api/library/${encodeURIComponent(item.id)}`;
  useEffect(() => {
    let active = true;
    api<LibraryVersion[]>(`${base}/versions`)
      .then((list) => {
        if (active) setVersions(list);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [base, item.version, revision]);
  // The version on screen: the server refuses if someone replaced it meanwhile.
  const current = versions.find((version) => version.current)?.version ?? item.version;
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError('');
    try {
      await action();
      setRevision((n) => n + 1);
      return true;
    } catch (err) {
      setError((err as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  return (
    <Modal titleId="lib-versions-title" onClose={close} busy={busy} className="lib-versions-modal">
      <Modal.Body>
        <h3 id="lib-versions-title">{i18n.t('Versions of {{name}}', { name: item.name })}</h3>
        <p className="dlg-hint">
          {i18n.t(
            'A replaced version keeps its file for 30 days. After that the file and what was sliced from it are deleted, and only the history stays. Pin a version to keep it.'
          )}
        </p>
        {item.can?.addVersion && (
          <form
            className="form lib-version-form"
            onSubmit={async (event) => {
              event.preventDefault();
              if (!file) return setError(i18n.t('Choose a non-empty file'));
              const query = new URLSearchParams({ name: file.name, message, base: String(current) });
              if (await run(() => window.LibraryBridge.upload(`${base}/versions?${query}`, file, setProgress))) {
                setFile(null);
                setMessage('');
              }
            }}
          >
            <label>
              {i18n.t('New version')}{' '}
              <input
                key={revision}
                type="file"
                accept={extensions}
                disabled={busy}
                onChange={(event) => setFile(event.target.files?.[0] || null)}
              />
            </label>
            <label>
              {i18n.t('What changed (optional)')}{' '}
              <input
                value={message}
                maxLength={1000}
                disabled={busy}
                onChange={(event) => setMessage(event.target.value)}
              />
            </label>
            <div>
              <Button variant="primary" type="submit" disabled={busy || !file}>
                {i18n.t('Upload version')}
              </Button>
            </div>
            <UploadProgress value={progress} />
          </form>
        )}
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
        <ol className="lib-versions">
          {versions.map((version) => (
            <VersionEntry
              key={version.version}
              item={item}
              version={version}
              busy={busy}
              restore={(number) => void run(() => api(`${base}/versions/${number}/restore`, 'POST', { base: current }))}
              pin={(number, pinned) => void run(() => api(`${base}/versions/${number}/pin`, 'PUT', { pinned }))}
              request={may('print:submit') ? request : undefined}
            />
          ))}
        </ol>
        <Modal.Actions>
          <Button variant="ghost" onClick={close} disabled={busy}>
            {i18n.t('Close')}
          </Button>
        </Modal.Actions>
      </Modal.Body>
    </Modal>
  );
}

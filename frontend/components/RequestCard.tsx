import i18n from '../i18n';
import { useEffect, useRef, useState } from 'react';
import { api, encodeFile } from '../api';
import type { RequestItem, RequestVersion, User } from '../types';
import { FileDrop } from './FileDrop';
import { Card } from './Card';
import { RequestSubmitButton } from './RequestSubmitButton';
import type { LibraryItem } from '../library/types';

const labels = { pending: 'In review', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };
declare global {
  interface Window {
    Preview?: {
      thumbnail: (item: { id: string; name: string; url: string }) => Promise<Blob>;
      mount: (
        item: LibraryItem,
        canvas: HTMLCanvasElement,
        callbacks: { ready: (dimensions: string) => void; error: (message: string) => void; fallback: () => void }
      ) => () => void;
    };
  }
}
let thumbnailWork: Promise<void> = Promise.resolve();

function Thumbnail({ item, notify }: { item: RequestItem; notify: (message: string, error?: boolean) => void }) {
  const [src, setSrc] = useState('');
  const supported = /\.(stl|obj|3mf)$/i.test(item.fileName);
  useEffect(() => {
    let active = true,
      url = '';
    setSrc('');
    if (supported)
      thumbnailWork = thumbnailWork
        .then(async () => {
          if (!active) return;
          if (!window.Preview && document.readyState !== 'complete')
            await new Promise<void>((resolve) => window.addEventListener('load', () => resolve(), { once: true }));
          if (!window.Preview || !active) return;
          const blob = await window.Preview.thumbnail({
            id: item.id,
            name: item.fileName,
            url: `/api/print-requests/${encodeURIComponent(item.id)}/file?version=${item.version}`,
          });
          if (active) {
            url = URL.createObjectURL(blob);
            setSrc(url);
          }
        })
        .catch(() => {});
    return () => {
      active = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [item.id, item.version, item.fileName]);
  return (
    <button
      type="button"
      className="request-thumb"
      aria-label={i18n.t('Open 3D preview of {{file}}', { file: item.fileName })}
      title={supported ? i18n.t('Open 3D preview') : i18n.t('3D preview is not available for this file')}
      disabled={!supported}
      onClick={(event) => {
        event.stopPropagation();
        if (!window.Preview) return notify(i18n.t('3D preview is not available'), true);
        window.dispatchEvent(
          new CustomEvent('hub:preview', {
            detail: {
              id: item.id,
              name: item.fileName,
              url: `/api/print-requests/${encodeURIComponent(item.id)}/file?version=${item.version}`,
              addedAt: item.createdAt,
            },
          })
        );
      }}
    >
      {src ? <img src={src} alt="" /> : i18n.t('No preview')}
    </button>
  );
}

export function RequestCard({
  item,
  user,
  refresh,
  notify,
}: {
  item: RequestItem;
  user: User;
  refresh: () => Promise<void>;
  notify: (message: string, error?: boolean) => void;
}) {
  const [file, setFile] = useState<File | null>(null),
    [reason, setReason] = useState(''),
    [detailsOpen, setDetailsOpen] = useState(false),
    [rejecting, setRejecting] = useState(false);
  const reasonInput = useRef<HTMLTextAreaElement>(null);
  const [versions, setVersions] = useState<RequestVersion[] | null>(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    setVersions(null);
  }, [item.version]);
  useEffect(() => {
    if (detailsOpen && rejecting) reasonInput.current?.focus();
  }, [detailsOpen, rejecting]);
  const canReview = item.status === 'pending' && ['admin', 'operator'].includes(user.role);
  const url = `/api/print-requests/${encodeURIComponent(item.id)}`;
  const detailsId = `request-details-${item.id}`;
  function toggleDetails() {
    setDetailsOpen((open) => !open);
    if (detailsOpen) setRejecting(false);
  }
  async function action(path: string, body: unknown, method = 'POST') {
    setBusy(true);
    try {
      await api(url + path, method, body);
      await refresh();
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card
      className="request-card"
      onClick={(event) => {
        if (
          (event.target as HTMLElement).closest(
            'button, a, input, select, textarea, label, summary, .request-details-content'
          )
        )
          return;
        toggleDetails();
      }}
    >
      <div className="request-card-heading">
        <Thumbnail item={item} notify={notify} />
        <button
          type="button"
          className="request-info request-card-toggle"
          aria-expanded={detailsOpen}
          aria-controls={detailsId}
          onClick={toggleDetails}
        >
          <span className="request-title">{item.title}</span>
          <span className="request-meta">
            <span className="request-status" data-status={item.status}>
              {i18n.t(labels[item.status])}
            </span>
            <span>
              {i18n.t('Version')} {item.version}
            </span>
            <time>{new Date(item.createdAt).toLocaleString()}</time>
          </span>
          <span className="request-model-name">{item.fileName}</span>
          {item.notes && <span className="request-notes">{item.notes}</span>}
        </button>
        {canReview && (
          <div className="request-review-actions" aria-label={i18n.t('Review actions')}>
            <button
              type="button"
              className="request-review-button approve"
              aria-label={i18n.t('Approve request')}
              title={i18n.t('Approve request')}
              disabled={busy}
              onClick={() => void action('/decision', { decision: 'approved', reason, version: item.version })}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="m5 12 4.5 4.5L19 7" />
              </svg>
            </button>
            <button
              type="button"
              className="request-review-button reject"
              aria-label={i18n.t('Reject request')}
              title={i18n.t('Reject request')}
              disabled={busy}
              onClick={() => {
                setDetailsOpen(true);
                setRejecting(true);
                if (detailsOpen && rejecting) reasonInput.current?.focus();
              }}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true">
                <path d="M6 6l12 12M18 6 6 18" />
              </svg>
            </button>
          </div>
        )}
      </div>
      <div className="request-details" id={detailsId} hidden={!detailsOpen}>
        <div className="request-details-content">
          <div className="request-info">
            <span className="request-detail-label">{i18n.t('Model')}</span>
            <a className="request-file" href={`${url}/file`}>
              {item.fileName}
            </a>
            {item.decisionReason && (
              <p className="request-notes">
                {i18n.t('Reason:')} {item.decisionReason}
              </p>
            )}
          </div>
          <details
            className="request-history"
            onToggle={(event) => {
              if (event.currentTarget.open && !versions)
                api<RequestVersion[]>(`${url}/history`)
                  .then(setVersions)
                  .catch((err: Error) => notify(err.message, true));
            }}
          >
            <summary>{i18n.t('Version history')}</summary>
            {versions?.map((version) => (
              <p key={version.version}>
                {i18n.t('Version')} {version.version} · {version.fileName} ·{' '}
                {version.decision ? labels[version.decision] : i18n.t('No decision')}
                {version.decisionReason && ` · ${version.decisionReason}`} · SHA-256 {version.fileSha256}
              </p>
            ))}
          </details>
          {canReview && rejecting && (
            <form
              className="form request-decision"
              onSubmit={(event) => {
                event.preventDefault();
                if (!reason.trim()) {
                  reasonInput.current?.focus();
                  return;
                }
                void action('/decision', { decision: 'rejected', reason, version: item.version });
              }}
            >
              <label className="request-reason-highlight">
                {i18n.t('Reason for rejection')}{' '}
                <textarea
                  ref={reasonInput}
                  rows={3}
                  maxLength={1000}
                  required
                  value={reason}
                  onChange={(event) => setReason(event.target.value)}
                />
              </label>
              <div className="request-decision-actions">
                <button type="submit" className="btn danger" disabled={busy}>
                  {i18n.t('Reject')}
                </button>
                <button type="button" className="btn ghost" disabled={busy} onClick={() => setRejecting(false)}>
                  {i18n.t('Cancel')}
                </button>
              </div>
            </form>
          )}
          {item.ownerId === user.id && user.role !== 'viewer' && item.status !== 'cancelled' && (
            <form
              className="form request-replace"
              onSubmit={async (event) => {
                event.preventDefault();
                try {
                  if (!file) throw new Error(i18n.t('Choose a file up to 20 MiB'));
                  await action(
                    '/file',
                    { version: item.version, fileName: file.name, fileBase64: await encodeFile(file) },
                    'PUT'
                  );
                } catch (err) {
                  notify((err as Error).message, true);
                }
              }}
            >
              <FileDrop onChange={setFile} hint={i18n.t('Replacing the file requires a new approval')} />
              <div className="request-replace-actions">
                {['pending', 'approved'].includes(item.status) && (
                  <button
                    type="button"
                    className="btn ghost danger request-cancel"
                    disabled={busy}
                    onClick={() => {
                      if (confirm(i18n.t('Cancel this request?'))) void action('/cancel', { version: item.version });
                    }}
                  >
                    {i18n.t('Cancel request')}
                  </button>
                )}
                <RequestSubmitButton busy={busy}>{i18n.t('Submit new version')}</RequestSubmitButton>
              </div>
            </form>
          )}
        </div>
      </div>
    </Card>
  );
}

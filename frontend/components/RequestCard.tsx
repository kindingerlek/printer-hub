import { useEffect, useState } from 'react';
import { api, encodeFile } from '../api';
import type { RequestItem, RequestVersion, User } from '../types';
import { FileDrop } from './FileDrop';
import { Card } from './Card';

const labels = { pending: 'In review', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };
declare global {
  interface Window {
    Preview?: { thumbnail: (item: { id: string; name: string; url: string }) => Promise<Blob> };
  }
}
let thumbnailWork: Promise<void> = Promise.resolve();

function Thumbnail({ item }: { item: RequestItem }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let active = true,
      url = '';
    setSrc('');
    if (/\.(stl|obj|3mf)$/i.test(item.fileName))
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
    <div className="request-thumb">{src ? <img src={src} alt={`Preview of ${item.fileName}`} /> : 'No preview'}</div>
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
    [reason, setReason] = useState('');
  const [versions, setVersions] = useState<RequestVersion[] | null>(null),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    setVersions(null);
  }, [item.version]);
  const url = `/api/print-requests/${encodeURIComponent(item.id)}`;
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
    <Card className="request-card">
      <div className="request-card-head">
        <Thumbnail item={item} />
        <div className="request-info">
          <h4 className="request-title">{item.title}</h4>
          <div className="request-meta">
            <span className="request-status" data-status={item.status}>
              {labels[item.status]}
            </span>
            <span>Version {item.version}</span>
            <time>{new Date(item.createdAt).toLocaleString()}</time>
          </div>
          <a className="request-file" href={`${url}/file`}>
            {item.fileName}
          </a>
          {item.notes && <p className="request-notes">{item.notes}</p>}
          {item.decisionReason && <p className="request-notes">Reason: {item.decisionReason}</p>}
        </div>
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
        <summary>Version history</summary>
        {versions?.map((v) => (
          <p key={v.version}>
            Version {v.version} · {v.fileName} · {v.decision ? labels[v.decision] : 'No decision'}
            {v.decisionReason && ` · ${v.decisionReason}`} · SHA-256 {v.fileSha256}
          </p>
        ))}
      </details>
      {item.ownerId === user.id && user.role !== 'viewer' && item.status !== 'cancelled' && (
        <form
          className="form request-replace"
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              if (!file) throw new Error('Choose a file up to 20 MiB');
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
          <FileDrop onChange={setFile} hint="Replacing the file requires a new approval" />
          <button className="btn small" disabled={busy}>
            Submit new version
          </button>
        </form>
      )}
      {item.ownerId === user.id && user.role !== 'viewer' && ['pending', 'approved'].includes(item.status) && (
        <button
          type="button"
          className="btn small ghost danger request-cancel"
          disabled={busy}
          onClick={() => {
            if (confirm('Cancel this request?')) void action('/cancel', { version: item.version });
          }}
        >
          Cancel request
        </button>
      )}
      {item.status === 'pending' && ['admin', 'operator'].includes(user.role) && (
        <div className="form request-decision">
          <label>
            Reason (required for rejection)
            <input maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <div className="request-decision-actions">
            <button
              type="button"
              className="btn primary"
              disabled={busy}
              onClick={() => void action('/decision', { decision: 'approved', reason, version: item.version })}
            >
              Approve
            </button>
            <button
              type="button"
              className="btn danger"
              disabled={busy}
              onClick={() => void action('/decision', { decision: 'rejected', reason, version: item.version })}
            >
              Reject
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}

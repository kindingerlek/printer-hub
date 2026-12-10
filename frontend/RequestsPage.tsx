import { useCallback, useEffect, useState } from 'react';
import { api, encodeFile } from './api';
import { FileDrop } from './components/FileDrop';
import { RequestCard } from './components/RequestCard';
import { Panel } from './components/Panel';
import type { Queue, RequestItem, User } from './types';

export function RequestsPage() {
  const [items, setItems] = useState<RequestItem[]>([]),
    [user, setUser] = useState<User | null>(null),
    [queue, setQueue] = useState<Queue | null>(null);
  const [message, setMessage] = useState(''),
    [error, setError] = useState(false),
    [reason, setReason] = useState('');
  const [title, setTitle] = useState(''),
    [notes, setNotes] = useState(''),
    [file, setFile] = useState<File | null>(null),
    [resetKey, setResetKey] = useState(0),
    [busy, setBusy] = useState(false);
  const notify = useCallback((text: string, failed = false) => {
    setMessage(text);
    setError(failed);
  }, []);
  const refresh = useCallback(async () => {
    const [requests, account, nextQueue] = await Promise.all([
      api<RequestItem[]>('/api/print-requests'),
      api<{ user: User }>('/api/auth/me'),
      api<Queue>('/api/print-requests/queue'),
    ]);
    setItems(requests);
    setUser(account.user);
    setQueue(nextQueue);
  }, []);
  useEffect(() => {
    void refresh().catch((err: Error) => notify(err.message, true));
  }, [refresh, notify]);
  const operator = user && ['admin', 'operator'].includes(user.role);
  async function move(index: number, delta: number) {
    if (!queue || !reason.trim()) return notify('Enter a reason for reordering', true);
    const order = queue.items.map((item) => item.id);
    [order[index], order[index + delta]] = [order[index + delta], order[index]];
    setBusy(true);
    try {
      await api('/api/print-requests/queue', 'PUT', { revision: queue.revision, order, reason });
      setReason('');
      await refresh();
    } catch (err) {
      notify((err as Error).message, true);
      await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <h2 className="page-h">Print requests</h2>
      {message && (
        <p className={error ? 'err' : 'dlg-hint'} role="status">
          {message}
        </p>
      )}
      <Panel>
        <Panel.Title>Approved requests queue</Panel.Title>
        <Panel.Description>The queue shows the planned order; it does not start prints.</Panel.Description>
        <div aria-live="polite">
          {queue && !queue.items.length && <p>No approved requests in the queue.</p>}
          {queue?.items.map((item, index) => (
            <p key={item.id || item.position}>
              {item.position}. {item.title || 'Another member’s request'}
              {item.mine && ' (yours)'}{' '}
              {operator && (
                <>
                  {([-1, 1] as const).map((delta) => (
                    <button
                      key={delta}
                      type="button"
                      className="btn small"
                      disabled={busy || index + delta < 0 || index + delta >= queue.items.length}
                      onClick={() => void move(index, delta)}
                    >
                      {delta < 0 ? 'Move up' : 'Move down'}
                    </button>
                  ))}
                </>
              )}
            </p>
          ))}
        </div>
        {operator && queue && queue.items.length >= 2 && (
          <label>
            Reason for reordering <input maxLength={1000} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
        )}
      </Panel>
      {user && user.role !== 'viewer' && (
        <Panel>
          <Panel.Title>New request</Panel.Title>
          <form
            className="form"
            onSubmit={async (event) => {
              event.preventDefault();
              setBusy(true);
              try {
                if (!file) throw new Error('Choose a file up to 20 MiB');
                await api('/api/print-requests', 'POST', {
                  title,
                  notes,
                  fileName: file.name,
                  fileBase64: await encodeFile(file),
                });
                setTitle('');
                setNotes('');
                setFile(null);
                setResetKey((n) => n + 1);
                notify('Request submitted');
                await refresh();
              } catch (err) {
                notify((err as Error).message, true);
              } finally {
                setBusy(false);
              }
            }}
          >
            <label>
              Title <input required maxLength={120} value={title} onChange={(e) => setTitle(e.target.value)} />
            </label>
            <label>
              Notes <textarea maxLength={4000} value={notes} onChange={(e) => setNotes(e.target.value)} />
            </label>
            <FileDrop key={resetKey} onChange={setFile} hint="One file, up to 20 MiB" />
            <div>
              <button className="btn primary" disabled={busy}>
                Submit for review
              </button>
            </div>
          </form>
        </Panel>
      )}
      <Panel>
        <Panel.Title>Requests</Panel.Title>
        <div id="request-list" aria-live="polite">
          {user && !items.length && <p>No requests yet.</p>}
          {user &&
            items.map((item) => (
              <RequestCard key={item.id} item={item} user={user} refresh={refresh} notify={notify} />
            ))}
        </div>
      </Panel>
    </>
  );
}

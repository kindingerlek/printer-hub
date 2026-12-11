import i18n from './i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { Button } from './components/Button';
import { NewRequestDialog } from './requests/NewRequestDialog';
import { RequestCard } from './components/RequestCard';
import { Panel } from './components/Panel';
import type { Queue, RequestItem, User } from './types';
import { ApprovedQueue, moveQueueItem } from './queue/ApprovedQueue';

export function RequestsPage() {
  const [items, setItems] = useState<RequestItem[]>([]),
    [user, setUser] = useState<User | null>(null),
    [queue, setQueue] = useState<Queue | null>(null);
  const [message, setMessage] = useState(''),
    [error, setError] = useState(false);
  const [newRequestOpen, setNewRequestOpen] = useState(false),
    [pendingId, setPendingId] = useState<string | null>(null);
  const pendingQueue = useRef(false),
    draggingQueue = useRef(false),
    deferredQueue = useRef<Queue | null>(null),
    queueEpoch = useRef(0);
  const notify = useCallback((text: string, failed = false) => {
    setMessage(text);
    setError(failed);
  }, []);
  const refresh = useCallback(async () => {
    const epoch = queueEpoch.current;
    const [requests, account, nextQueue] = await Promise.all([
      api<RequestItem[]>('/api/print-requests'),
      api<{ user: User }>('/api/auth/me'),
      api<Queue>('/api/print-requests/queue'),
    ]);
    setItems(requests);
    setUser(account.user);
    if (!pendingQueue.current && epoch === queueEpoch.current) {
      if (draggingQueue.current) deferredQueue.current = nextQueue;
      else setQueue(nextQueue);
    }
  }, []);
  useEffect(() => {
    void refresh().catch((err: Error) => notify(err.message, true));
  }, [refresh, notify]);
  async function move(id: string, target: number) {
    if (!queue || pendingQueue.current || user?.role !== 'admin') return;
    const items = moveQueueItem(queue.items, id, target);
    if (items === queue.items) return;
    const order = items.map((item) => item.id);
    if (order.some((entry) => !entry)) return notify(i18n.t('Unable to reorder this queue'), true);
    pendingQueue.current = true;
    queueEpoch.current++;
    setPendingId(id);
    setQueue({ ...queue, items });
    try {
      const updated = await api<Queue>('/api/print-requests/queue', 'PUT', { revision: queue.revision, order });
      setQueue(updated);
      notify(i18n.t('Queue order saved'));
    } catch (err) {
      notify((err as Error).message, true);
      setQueue(queue);
      try {
        setQueue(await api<Queue>('/api/print-requests/queue'));
      } catch {
        /* Keep the previous order if the server is unreachable. */
      }
    } finally {
      pendingQueue.current = false;
      setPendingId(null);
    }
  }
  return (
    <>
      <header className="requests-heading">
        <h2 className="page-h">{i18n.t('Print requests')}</h2>
        {user && user.role !== 'viewer' && (
          <Button variant="primary" aria-label={i18n.t('Create new request')} onClick={() => setNewRequestOpen(true)}>
            + <span>{i18n.t('New request')}</span>
          </Button>
        )}
      </header>
      {message && (
        <p className={error ? 'err' : 'dlg-hint'} role="status">
          {message}
        </p>
      )}
      <Panel>
        <Panel.Title>{i18n.t('Approved requests queue')}</Panel.Title>
        <Panel.Description>{i18n.t('The queue shows the planned order; it does not start prints.')}</Panel.Description>
        {queue && (
          <ApprovedQueue
            items={queue.items}
            canReorder={user?.role === 'admin'}
            pendingId={pendingId}
            disabled={!!pendingId}
            onDrop={(id, target) => void move(id, target)}
            onDragStateChange={(dragging, dropped) => {
              draggingQueue.current = dragging;
              if (!dragging) {
                if (!dropped && deferredQueue.current && !pendingQueue.current) setQueue(deferredQueue.current);
                deferredQueue.current = null;
              }
            }}
          />
        )}
      </Panel>
      {newRequestOpen && user && user.role !== 'viewer' && (
        <NewRequestDialog
          close={() => setNewRequestOpen(false)}
          created={() => {
            notify(i18n.t('Request submitted'));
            void refresh().catch((err: Error) =>
              notify(i18n.t('Request submitted, but could not refresh: {{error}}', { error: err.message }), true)
            );
          }}
        />
      )}
      <Panel>
        <Panel.Title>{i18n.t('Requests')}</Panel.Title>
        <div id="request-list" aria-live="polite">
          {user && !items.length && <p>{i18n.t('No requests yet.')}</p>}
          {user &&
            items.map((item) => (
              <RequestCard key={item.id} item={item} user={user} refresh={refresh} notify={notify} />
            ))}
        </div>
      </Panel>
    </>
  );
}

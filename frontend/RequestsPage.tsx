import i18n from './i18n';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { NewRequestDialog } from './requests/NewRequestDialog';
import { RequestCard } from './components/RequestCard';
import { Panel } from './components/Panel';
import { can } from './permissions';
import type { Queue, QueueItem, RequestItem, User } from './types';
import { ApprovedQueue, moveQueueItem } from './queue/ApprovedQueue';
import { PrintRequestButton } from './queue/PrintRequestButton';
import { WithdrawButton } from './queue/WithdrawButton';

export function RequestsPage({ mode = 'review' }: { mode?: 'review' | 'queue' | 'new' }) {
  const [items, setItems] = useState<RequestItem[]>([]),
    [user, setUser] = useState<User | null>(null),
    [queue, setQueue] = useState<Queue | null>(null);
  const [message, setMessage] = useState(''),
    [error, setError] = useState(false);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const pendingQueue = useRef(false),
    draggingQueue = useRef(false),
    deferredQueue = useRef<Queue | null>(null),
    queueEpoch = useRef(0),
    heading = useRef<HTMLHeadingElement>(null);
  const notify = useCallback((text: string, failed = false) => {
    setMessage(text);
    setError(failed);
  }, []);
  const refresh = useCallback(async () => {
    const epoch = queueEpoch.current;
    const account = await api<{ user: User }>('/api/auth/me');
    const [requests, nextQueue] = await Promise.all([
      can(account.user, 'requests:view') ? api<RequestItem[]>('/api/print-requests') : [],
      can(account.user, 'queue:view') ? api<Queue>('/api/print-requests/queue') : null,
    ]);
    setItems(requests);
    setUser(account.user);
    if (!pendingQueue.current && epoch === queueEpoch.current) {
      if (draggingQueue.current) deferredQueue.current = nextQueue;
      // Answers can arrive out of order.
      else setQueue((shown) => (shown && nextQueue && nextQueue.revision < shown.revision ? shown : nextQueue));
    }
  }, []);
  useEffect(() => {
    const load = () => void refresh().catch((err: Error) => notify(err.message, true));
    load();
    window.addEventListener('hub:queue', load);
    return () => window.removeEventListener('hub:queue', load);
  }, [refresh, notify]);
  async function move(id: string, target: number) {
    if (!queue || pendingQueue.current || !can(user, 'queue:manage')) return;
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
  async function withdraw(item: QueueItem) {
    if (!queue || !item.id || pendingQueue.current) return;
    pendingQueue.current = true;
    queueEpoch.current++;
    setPendingId(item.id);
    try {
      await api(`/api/print-requests/${encodeURIComponent(item.id)}/withdraw`, 'POST', {
        version: item.version,
        revision: queue.revision,
      });
      notify(i18n.t('Removed from the queue'));
      heading.current?.focus(); // its button is about to go
    } catch (err) {
      notify((err as Error).message, true);
    } finally {
      pendingQueue.current = false;
      await refresh().catch(() => {}); // keeps the list as it was if the server is unreachable
      setPendingId(null);
    }
  }
  return (
    <>
      {mode !== 'new' && (
        <h2 className="page-h" ref={heading} tabIndex={-1}>
          {i18n.t(mode === 'queue' ? 'Approved requests queue' : 'Print requests')}
        </h2>
      )}
      {message && (
        <p className={error ? 'err' : 'dlg-hint'} role="status">
          {message}
        </p>
      )}
      {mode === 'queue' && (
        <Panel>
          <Panel.Title>{i18n.t('Approved requests queue')}</Panel.Title>
          <Panel.Description>
            {i18n.t('The queue shows the planned order. Nothing prints until someone starts it.')}
          </Panel.Description>
          {queue && (
            <ApprovedQueue
              items={queue.items.map((entry) => ({
                ...entry,
                ...(entry.mine && user ? { ownerId: user.id, ownerName: user.username } : {}),
                request: items.find((item) => item.id === entry.id),
              }))}
              notify={notify}
              actions={(item) => (
                <>
                  {item.request && <PrintRequestButton request={item.request} disabled={!!pendingId} />}
                  <WithdrawButton
                    item={item}
                    user={user}
                    disabled={!!pendingId}
                    withdraw={(entry) => void withdraw(entry)}
                  />
                </>
              )}
              canReorder={can(user, 'queue:manage')}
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
      )}
      {mode === 'new' && can(user, 'print:submit') && (
        <NewRequestDialog
          page
          close={() => {}}
          created={(item) => {
            location.hash = `#request/${encodeURIComponent(item.id)}`;
          }}
        />
      )}
      {mode === 'review' && (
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
      )}
    </>
  );
}

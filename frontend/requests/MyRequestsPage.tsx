import { useCallback, useEffect, useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { Button } from '../components/Button';
import { RequestCard } from '../components/RequestCard';
import { can } from '../permissions';
import type { RequestItem, User } from '../types';
import { NewRequestDialog } from './NewRequestDialog';

const asksForNew = () => location.hash === '#request-new';

export function MyRequestsPage() {
  const [items, setItems] = useState<RequestItem[] | null>(null),
    [user, setUser] = useState<User | null>(null),
    [creating, setCreating] = useState(asksForNew),
    [message, setMessage] = useState(''),
    [error, setError] = useState(false);
  const notify = useCallback((text: string, failed = false) => {
    setMessage(text);
    setError(failed);
  }, []);
  const refresh = useCallback(async () => {
    const [requests, account] = await Promise.all([
      api<RequestItem[]>('/api/print-requests?mine=1'),
      api<{ user: User }>('/api/auth/me'),
    ]);
    setItems(requests);
    setUser(account.user);
  }, []);
  useEffect(() => {
    const load = () => void refresh().catch((err: Error) => notify(err.message, true));
    const route = () => asksForNew() && setCreating(true);
    load();
    // Decisions and finished prints arrive as notifications.
    window.addEventListener('hub:queue', load);
    window.addEventListener('hub:notifications', load);
    window.addEventListener('hashchange', route);
    return () => {
      window.removeEventListener('hub:queue', load);
      window.removeEventListener('hub:notifications', load);
      window.removeEventListener('hashchange', route);
    };
  }, [refresh, notify]);
  function close() {
    setCreating(false);
    // So reloading doesn't open the form again.
    if (asksForNew()) history.replaceState(null, '', '#my-requests');
  }
  function created() {
    notify(i18n.t('Request sent for review'));
    void refresh().catch((err: Error) => notify(err.message, true));
  }
  const maySubmit = can(user, 'print:submit');
  return (
    <>
      <div className="requests-heading">
        <h2 className="page-h">{i18n.t('My requests')}</h2>
        {maySubmit && (
          <Button variant="primary" onClick={() => setCreating(true)}>
            {i18n.t('New request')}
          </Button>
        )}
      </div>
      <p className="dlg-hint">
        {i18n.t(
          'Everything you asked to print. Approved requests can go to the print queue; printing one again takes a new request.'
        )}
      </p>
      {message && (
        <p className={error ? 'err' : 'dlg-hint'} role="status">
          {message}
        </p>
      )}
      <div id="my-request-list">
        {items && !items.length && <p>{i18n.t('No requests yet.')}</p>}
        {user &&
          items?.map((item) => (
            <RequestCard key={item.id} item={item} user={user} refresh={refresh} notify={notify} repeated={created} />
          ))}
      </div>
      {creating && maySubmit && <NewRequestDialog close={close} created={created} />}
    </>
  );
}

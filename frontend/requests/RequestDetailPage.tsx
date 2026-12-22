import { useCallback, useEffect, useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { RequestCard } from '../components/RequestCard';
import { canOpen } from '../permissions';
import type { RequestItem, User } from '../types';

export function RequestDetailPage() {
  const [item, setItem] = useState<RequestItem | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const id = location.hash.split('/')[1] || '';
  const refresh = useCallback(async () => {
    const [request, account] = await Promise.all([
      api<RequestItem>(`/api/print-requests/${id}`),
      api<{ user: User }>('/api/auth/me'),
    ]);
    setItem(request);
    setUser(account.user);
  }, [id]);
  useEffect(() => {
    setLoading(true);
    setItem(null);
    setMessage('');
    void refresh()
      .catch((err: Error) => setMessage(err.message))
      .finally(() => setLoading(false));
  }, [refresh]);
  const mine = !!user && (item?.ownerId === user.id || !canOpen(user, 'requests'));
  return (
    <>
      <a className="request-back" href={mine ? '#my-requests' : '#requests'}>
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path d="M19 12H5m0 0 6-6m-6 6 6 6" />
        </svg>
        {i18n.t(mine ? 'Back to my requests' : 'Back to requests')}
      </a>
      <h2 className="page-h">{i18n.t('Request details')}</h2>
      {loading && <p>{i18n.t('Loading…')}</p>}
      {message && (
        <p className="err" role="alert">
          {message}
        </p>
      )}
      {item && user && (
        <div data-link={`#request/${item.id}`} className="request-target">
          <RequestCard item={item} user={user} refresh={refresh} notify={setMessage} initiallyOpen />
        </div>
      )}
    </>
  );
}

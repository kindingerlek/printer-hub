import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { Button } from '../components/Button';
import { Panel } from '../components/Panel';

type Pref = { type: string; bell: boolean; push: boolean };
const labels: Record<string, string> = {
  'maintenance.due': 'Maintenance due',
  'request.review': 'Requests waiting for review',
  'print.finished': 'Prints that end',
  'spool.low': 'Filament below 10%',
};
const supported = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window;
const keyBytes = (key: string) =>
  Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));

export function NotificationSettings() {
  const { t } = useTranslation();
  const [prefs, setPrefs] = useState<Pref[]>([]);
  const [publicKey, setPublicKey] = useState('');
  const [active, setActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    let current = true;
    void (async () => {
      try {
        const data = await api<{ publicKey: string; types: Pref[] }>('/api/notifications/settings');
        if (!current) return;
        setPrefs(data.types);
        setPublicKey(data.publicKey);
        if (!supported()) return;
        const subscription = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
        // Belongs to the session that is signed in now.
        if (subscription) await api('/api/notifications/subscribe', 'POST', subscription);
        if (current) setActive(!!subscription);
      } catch (e) {
        if (current) setError((e as Error).message);
      }
    })();
    return () => {
      current = false;
    };
  }, []);
  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError('');
    try {
      await work();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const change = (type: string, patch: Partial<Pref>) =>
    run(async () => {
      const types = prefs.map((p) => (p.type === type ? { ...p, ...patch } : p));
      setPrefs((await api<{ types: Pref[] }>('/api/notifications/settings', 'PUT', { types })).types);
    });
  const turnOn = () =>
    run(async () => {
      if ((await Notification.requestPermission()) !== 'granted')
        throw new Error(t('Allow notifications for this site in the browser settings.'));
      await navigator.serviceWorker.register('/sw.js');
      const { pushManager } = await navigator.serviceWorker.ready;
      const subscription = await pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: keyBytes(publicKey),
      });
      await api('/api/notifications/subscribe', 'POST', subscription);
      setActive(true);
    });
  const turnOff = () =>
    run(async () => {
      const subscription = await (await navigator.serviceWorker.getRegistration())?.pushManager.getSubscription();
      if (subscription) {
        await api('/api/notifications/unsubscribe', 'POST', { endpoint: subscription.endpoint });
        await subscription.unsubscribe();
      }
      setActive(false);
    });
  return (
    <Panel>
      <Panel.Header>
        <Panel.Title>{t('Notifications')}</Panel.Title>
        {supported() && (
          <Button size="small" disabled={busy || !publicKey} onClick={() => void (active ? turnOff() : turnOn())}>
            {t(active ? 'Turn off push in this browser' : 'Turn on push in this browser')}
          </Button>
        )}
      </Panel.Header>
      <p className="dlg-hint">
        {t(
          !window.isSecureContext
            ? 'Push notifications need the hub to be opened over HTTPS.'
            : !supported()
              ? 'This browser doesn’t offer push here. On an iPhone or iPad, add the hub to the Home Screen first.'
              : active
                ? 'This browser gets push notifications until you sign out.'
                : 'Push notifications arrive even when the hub is closed.'
        )}
      </p>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      <table className="table notification-settings">
        <thead>
          <tr>
            <th>{t('Event')}</th>
            <th>{t('Bell')}</th>
            <th>{t('Push')}</th>
          </tr>
        </thead>
        <tbody>
          {prefs.map((p) => (
            <tr key={p.type}>
              <td>{t(labels[p.type])}</td>
              <td>
                <input
                  type="checkbox"
                  aria-label={`${t(labels[p.type])} · ${t('Bell')}`}
                  checked={p.bell}
                  disabled={busy}
                  onChange={(e) => void change(p.type, { bell: e.target.checked })}
                />
              </td>
              <td>
                <input
                  type="checkbox"
                  aria-label={`${t(labels[p.type])} · ${t('Push')}`}
                  checked={p.bell && p.push}
                  disabled={busy || !p.bell}
                  onChange={(e) => void change(p.type, { push: e.target.checked })}
                />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </Panel>
  );
}

import { createContext, useContext, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { api } from '../api';
import { NOTIFICATION_GROUPS } from '../../lib/notification-catalog';
import { describeNotification } from '../../lib/notification-text';
import { useCurrency } from '../currency';
import { Button } from '../components/Button';
import { Panel } from '../components/Panel';

type Channels = { bell: boolean; push: boolean };
export type Pref = Channels & { type: string; standard: Channels };
type Change = Channels & { type: string };
const channels = ['bell', 'push'] as const;
const channelLabels = { bell: 'Bell', push: 'Push' };
const supported = () => window.isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window;
const keyBytes = (key: string) =>
  Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
// Push goes with the bell, so on its own it does nothing.
const isOn = (p: Pref, channel: keyof Channels) => p.bell && p[channel];
const customized = (p: Pref) => p.bell !== p.standard.bell || p.push !== p.standard.push;

// What one of these looks like when it arrives.
function Example({ id, type, example }: { id: string; type: string; example: Record<string, any> }) {
  const { t, i18n } = useTranslation();
  const currency = useContext(ExampleCurrency);
  const day = (ahead: number) => {
    const d = new Date();
    d.setDate(d.getDate() + ahead);
    return d.toLocaleDateString('sv-SE');
  };
  const params = Object.fromEntries(
    Object.entries(example).map(([key, value]) => [key, typeof value === 'string' ? t(value) : value])
  );
  // These pick the wording, so they stay as they are.
  for (const key of ['outcome', 'decision', 'change', 'kind']) if (key in example) params[key] = example[key];
  if (example.dueIn != null) params.dueDate = day(example.dueIn);
  const { title, body } = describeNotification(
    { type, params: { currency, ...params } },
    { t: (key, values) => t(key, values || {}), today: day(0), locale: i18n.language }
  );
  return (
    <span className="notice-example" id={id}>
      <span className="visually-hidden">{t('Example')}: </span>
      <strong>{title}</strong>
      <span>{body}</span>
    </span>
  );
}
const ExampleCurrency = createContext('BRL');

// The events by subject, each with the ones this account can get.
export function EventTable({ prefs, busy, save }: { prefs: Pref[]; busy: boolean; save: (changes: Change[]) => void }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<string[]>([]);
  const toggle = (id: string) => setOpen((now) => (now.includes(id) ? now.filter((o) => o !== id) : [...now, id]));
  const byType = new Map(prefs.map((p) => [p.type, p]));
  const set = (list: Pref[], channel: keyof Channels, on: boolean) =>
    save(list.map(({ type, bell, push }) => ({ type, bell, push, [channel]: on })));
  const groups = NOTIFICATION_GROUPS.map((group) => ({
    ...group,
    types: group.types.flatMap((entry) => {
      const pref = byType.get(entry.type);
      return pref ? [{ ...entry, pref }] : [];
    }),
  })).filter((group) => group.types.length);
  return (
    <table className="table notification-settings">
      <thead>
        <tr>
          <th scope="col">{t('Event')}</th>
          {channels.map((channel) => (
            <th scope="col" key={channel}>
              {t(channelLabels[channel])}
            </th>
          ))}
        </tr>
      </thead>
      {groups.map((group) => {
        const list = group.types.map(({ pref }) => pref);
        return (
          <tbody key={group.id}>
            <tr className="notification-group">
              <th scope="rowgroup">
                <button
                  type="button"
                  className="notification-toggle"
                  aria-expanded={open.includes(group.id)}
                  onClick={() => toggle(group.id)}
                >
                  <svg viewBox="0 0 24 24" aria-hidden="true">
                    <path d="m9 6 6 6-6 6" />
                  </svg>
                  <span>{t(group.label)}</span>
                  <small>
                    {t('{{on}} of {{total}} on', { on: list.filter((p) => p.bell).length, total: list.length })}
                  </small>
                </button>
              </th>
              {channels.map((channel) => {
                // Push can only follow the events whose bell is on.
                const able = channel === 'bell' ? list : list.filter((p) => p.bell);
                const on = able.filter((p) => isOn(p, channel)).length;
                return (
                  <td key={channel}>
                    <input
                      type="checkbox"
                      aria-label={`${t(group.label)} · ${t(channelLabels[channel])}`}
                      checked={!!able.length && on === able.length}
                      ref={(input) => {
                        if (input) input.indeterminate = on > 0 && on < able.length;
                      }}
                      disabled={busy || !able.length}
                      onChange={(e) => set(able, channel, e.target.checked)}
                    />
                  </td>
                );
              })}
            </tr>
            {group.types.map(({ type, label, example, pref }) => (
              <tr key={type} hidden={!open.includes(group.id)}>
                <td>
                  {t(label)}
                  <Example id={`example-${type}`} type={type} example={example} />
                </td>
                {channels.map((channel) => (
                  <td key={channel}>
                    <input
                      type="checkbox"
                      aria-label={`${t(label)} · ${t(channelLabels[channel])}`}
                      aria-describedby={`example-${type}`}
                      checked={isOn(pref, channel)}
                      disabled={busy || (channel === 'push' && !pref.bell)}
                      onChange={(e) => set([pref], channel, e.target.checked)}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        );
      })}
    </table>
  );
}

export function NotificationSettings() {
  const { t } = useTranslation();
  const currency = useCurrency();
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
  const save = (types: Change[]) =>
    run(async () => {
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
  const changed = prefs.filter(customized);
  return (
    <Panel data-link="#account/notifications">
      <Panel.Header>
        <Panel.Title>{t('Notifications and events')}</Panel.Title>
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
      <div className="notification-defaults">
        <p className="dlg-hint">
          {t('Only the events your permissions allow are listed. They start out as usual for your role.')}
        </p>
        <Button
          size="small"
          variant="ghost"
          disabled={busy || !changed.length}
          onClick={() => void save(changed.map(({ type, standard }) => ({ type, ...standard })))}
        >
          {t('Restore defaults')}
        </Button>
      </div>
      <ExampleCurrency.Provider value={currency}>
        <EventTable prefs={prefs} busy={busy} save={(changes) => void save(changes)} />
      </ExampleCurrency.Provider>
    </Panel>
  );
}

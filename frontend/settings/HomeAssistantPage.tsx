import { useEffect, useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { allPrinters } from '../../lib/permissions';
import { currentUser, may } from '../permissions';
import { Button } from '../components/Button';
import { Panel } from '../components/Panel';
import { HomeActionsPanel } from './HomeActionsForm';
import { SettingsTabs } from '../components/SettingsTabs';

type Settings = {
  enabled: boolean;
  url: string;
  username: string;
  passwordSet: boolean;
  prefix: string;
  base: string;
  hubUrl: string;
  controls: boolean;
};
type Status = { state: 'off' | 'connecting' | 'connected' | 'error'; error: string | null };
export type HomeAssistantInfo = { managed: boolean; settings: Settings; status: Status };

// Text and the pill colour (a printer status) for each connection state.
const states: Record<Status['state'], [string, string]> = {
  off: ['Turned off', 'offline'],
  connecting: ['Connecting…', 'busy'],
  connected: ['Connected', 'idle'],
  error: ['Not connected', 'error'],
};

export function HomeAssistantForm({
  info,
  saved,
}: {
  info: HomeAssistantInfo;
  saved: (info: HomeAssistantInfo) => void;
}) {
  const [form, setForm] = useState(info.settings),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const set = <K extends keyof Settings>(key: K, value: Settings[K]) => {
    setForm((old) => ({ ...old, [key]: value }));
    setMessage(null);
  };
  const locked = info.managed || !allPrinters(currentUser()),
    mayControl = may('print:control') && may('print:cancel');
  const run = async (test: boolean) => {
    setBusy(true);
    setMessage(null);
    const { passwordSet, ...values } = form;
    const body = { ...values, password };
    try {
      if (test) {
        await api('/api/home-assistant/test', 'POST', body);
        setMessage({ text: i18n.t('The broker accepted the connection.'), bad: false });
      } else {
        const next = await api<HomeAssistantInfo>('/api/home-assistant', 'PUT', body);
        setForm(next.settings);
        setPassword('');
        saved(next);
        setMessage({ text: i18n.t('Saved'), bad: false });
      }
    } catch (err) {
      setMessage({ text: (err as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };
  const [stateText, stateColor] = states[info.status.state];
  return (
    <Panel>
      <Panel.Header>
        <Panel.Title>Home Assistant</Panel.Title>
        <span className="pill" data-s={stateColor} role="status">
          {i18n.t(stateText)}
        </span>
      </Panel.Header>
      <form
        className="form"
        onSubmit={(event) => {
          event.preventDefault();
          void run(false);
        }}
      >
        <p className="dlg-hint">
          {i18n.t(
            'Each printer appears in Home Assistant as a device, with its status, progress, temperatures and time left. It needs an MQTT broker that Home Assistant also uses.'
          )}
        </p>
        {info.status.error && (
          <p className="err" role="alert">
            {i18n.t(info.status.error)}
          </p>
        )}
        {info.managed && (
          <p className="dlg-hint">
            {i18n.t(
              'Set up with environment variables on the hub container (HA_MQTT_URL). Remove them to change the settings here.'
            )}
          </p>
        )}
        {!info.managed && locked && <p className="dlg-hint">{i18n.t('This needs access to every printer')}</p>}
        <label className="check">
          <input
            type="checkbox"
            checked={form.enabled}
            disabled={locked || busy}
            onChange={(event) => set('enabled', event.target.checked)}
          />{' '}
          {i18n.t('Publish printers to Home Assistant')}
        </label>
        <label>
          {i18n.t('Broker address')}{' '}
          <input
            value={form.url}
            required={form.enabled}
            disabled={locked || busy}
            placeholder="mqtt://192.168.1.20:1883"
            spellCheck={false}
            autoCapitalize="none"
            onChange={(event) => set('url', event.target.value)}
          />
        </label>
        <div className="form-row">
          <label>
            {i18n.t('Broker username')}{' '}
            <input
              value={form.username}
              disabled={locked || busy}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              onChange={(event) => set('username', event.target.value)}
            />
          </label>
          <label>
            {i18n.t('Broker password')}{' '}
            <input
              type="password"
              value={password}
              disabled={locked || busy}
              autoComplete="new-password"
              placeholder={form.passwordSet ? i18n.t('Saved. Leave blank to keep it') : ''}
              onChange={(event) => {
                setPassword(event.target.value);
                setMessage(null);
              }}
            />
          </label>
        </div>
        <label className="check">
          <input
            type="checkbox"
            checked={form.controls}
            disabled={locked || busy || (!mayControl && !form.controls)}
            onChange={(event) => set('controls', event.target.checked)}
          />{' '}
          {i18n.t('Add pause, resume and cancel buttons')}
        </label>
        <p className="dlg-hint">
          {i18n.t(
            'Anyone who can use Home Assistant or publish to the broker could then pause, resume or cancel prints, whatever their permissions here.'
          )}
          {!mayControl && ` ${i18n.t('The buttons need permission to pause, resume and cancel prints')}.`}
        </p>
        <details className="ps-advanced">
          <summary>{i18n.t('Advanced')}</summary>
          <label>
            {i18n.t('Hub address')}{' '}
            <input
              value={form.hubUrl}
              disabled={locked || busy}
              placeholder="http://192.168.1.30:3000"
              spellCheck={false}
              autoCapitalize="none"
              onChange={(event) => set('hubUrl', event.target.value)}
            />
          </label>
          <p className="dlg-hint">{i18n.t('Adds a link to the hub on each device in Home Assistant.')}</p>
          <div className="form-row">
            <label>
              {i18n.t('Discovery prefix')}{' '}
              <input
                value={form.prefix}
                disabled={locked || busy}
                placeholder="homeassistant"
                spellCheck={false}
                autoCapitalize="none"
                onChange={(event) => set('prefix', event.target.value)}
              />
            </label>
            <label>
              {i18n.t('Hub topic')}{' '}
              <input
                value={form.base}
                disabled={locked || busy}
                placeholder="printer-hub"
                spellCheck={false}
                autoCapitalize="none"
                onChange={(event) => set('base', event.target.value)}
              />
            </label>
          </div>
          <p className="dlg-hint">
            {i18n.t(
              'Change the prefix only if you changed it in Home Assistant. If more than one hub uses the broker, give each its own topic.'
            )}
          </p>
        </details>
        {message && (
          <p className={message.bad ? 'err' : 'dlg-hint'} role={message.bad ? 'alert' : 'status'}>
            {message.text}
          </p>
        )}
        {!locked && (
          <div className="actions">
            <Button disabled={busy || !form.url.trim()} onClick={() => void run(true)}>
              {i18n.t('Test connection')}
            </Button>
            <Button variant="primary" type="submit" disabled={busy}>
              {i18n.t('Save')}
            </Button>
          </div>
        )}
      </form>
    </Panel>
  );
}

export function HomeAssistantPage() {
  const [info, setInfo] = useState<HomeAssistantInfo | null>(null),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    const load = () =>
      api<HomeAssistantInfo>('/api/home-assistant')
        .then((next) => {
          if (!active) return;
          setInfo(next);
          setError('');
        })
        .catch((err: Error) => {
          if (active) setError(err.message);
        });
    void load();
    // Keeps the connection state current; the form keeps what was typed.
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 4000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, []);
  return (
    <>
      <h2 className="page-h">{i18n.t('Settings')}</h2>
      <SettingsTabs current="home-assistant" />
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {info && <HomeAssistantForm info={info} saved={setInfo} />}
      {allPrinters(currentUser()) && <HomeActionsPanel />}
    </>
  );
}

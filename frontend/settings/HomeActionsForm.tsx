import { useEffect, useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { Button } from '../components/Button';
import { Panel } from '../components/Panel';

type Via = 'webhook' | 'mqtt';
// `saved` is the server of a webhook that is already set; its address stays in the hub.
type Target = { via: Via; target: string; saved?: string };
// Where the plug's state comes from. The token is made by the hub when saved.
type Source = { via: 'webhook'; token?: string } | { via: 'mqtt'; topic: string };
type Plug = Target & { state?: Source | null };
type Automation = Target & { id?: string; key: string; name: string; printer: string };
export type HomeActionsInfo = {
  power: Record<string, Plug>;
  automations: (Target & { id: string; name: string; printer: string })[];
};
type PrinterName = { id: string; name: string };

function TargetFields({
  value,
  disabled,
  onChange,
  topic,
}: {
  value: Target;
  disabled: boolean;
  onChange: (next: Target) => void;
  topic: string;
}) {
  return (
    <>
      <label>
        {i18n.t('Send with')}{' '}
        <select
          value={value.via}
          disabled={disabled}
          onChange={(event) => onChange({ via: event.target.value as Via, target: '' })}
        >
          <option value="webhook">Webhook</option>
          <option value="mqtt">MQTT</option>
        </select>
      </label>
      <label>
        {value.via === 'webhook' ? i18n.t('Webhook address') : i18n.t('MQTT topic')}{' '}
        <input
          value={value.target}
          required={!value.saved}
          disabled={disabled}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={
            value.via === 'mqtt'
              ? topic
              : value.saved
                ? i18n.t('Saved for {{host}}. Leave blank to keep it', { host: value.saved })
                : 'http://homeassistant.local:8123/api/webhook/…'
          }
          onChange={(event) => onChange({ ...value, target: event.target.value })}
        />
      </label>
    </>
  );
}

function SourceFields({
  id,
  value,
  onChange,
}: {
  id: string;
  value?: Source | null;
  onChange: (next: Source | null) => void;
}) {
  const [copied, setCopied] = useState(false);
  const address =
    value?.via === 'webhook' && value.token
      ? `${typeof location === 'undefined' ? '' : location.origin}/api/hooks/power/${value.token}`
      : '';
  return (
    <>
      <div className="form-row">
        <label>
          {i18n.t('Power state')}{' '}
          <select
            value={value?.via || ''}
            onChange={(event) => {
              const via = event.target.value;
              setCopied(false);
              onChange(via === 'webhook' ? { via } : via === 'mqtt' ? { via, topic: '' } : null);
            }}
          >
            <option value="">{i18n.t('Not reported')}</option>
            <option value="webhook">Webhook</option>
            <option value="mqtt">MQTT</option>
          </select>
        </label>
        {value?.via === 'mqtt' && (
          <label>
            {i18n.t('MQTT topic')}{' '}
            <input
              value={value.topic}
              required
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              placeholder={`printer-hub/${id}/power/state`}
              onChange={(event) => onChange({ via: 'mqtt', topic: event.target.value })}
            />
          </label>
        )}
        {address && (
          <label>
            {i18n.t('Address for Home Assistant to call')}{' '}
            <input value={address} readOnly spellCheck={false} onFocus={(event) => event.target.select()} />
          </label>
        )}
      </div>
      {address && typeof navigator !== 'undefined' && navigator.clipboard && (
        <Button
          size="small"
          onClick={() =>
            void navigator.clipboard.writeText(address).then(
              () => setCopied(true),
              () => setCopied(false)
            )
          }
        >
          {copied ? i18n.t('Copied') : i18n.t('Copy address')}
        </Button>
      )}
      <p className="dlg-hint">
        {!value
          ? i18n.t('The hub takes the printer as on while it answers.')
          : value.via === 'mqtt'
            ? i18n.t('The topic should carry ON or OFF.')
            : address
              ? i18n.t(
                  'Home Assistant should POST {"state":"on"} or {"state":"off"} here when the plug changes. Keep this address private.'
                )
              : i18n.t('Save to get the address that Home Assistant should call.')}
      </p>
    </>
  );
}

const withKeys = (list: HomeActionsInfo['automations']): Automation[] =>
  list.map((entry) => ({ ...entry, key: entry.id }));

export function HomeActionsForm({ info, printers }: { info: HomeActionsInfo; printers: PrinterName[] }) {
  const [stored, setStored] = useState(info.power),
    [power, setPower] = useState(info.power),
    [automations, setAutomations] = useState(() => withKeys(info.automations)),
    [busy, setBusy] = useState(false),
    [message, setMessage] = useState<{ text: string; bad: boolean } | null>(null);
  const change = (key: string, next: Partial<Automation>) => {
    setAutomations((old) => old.map((entry) => (entry.key === key ? { ...entry, ...next } : entry)));
    setMessage(null);
  };
  const setPlug = (id: string, next: Plug | null) => {
    setPower((old) => {
      const { [id]: _old, ...rest } = old;
      return next ? { ...rest, [id]: next } : rest;
    });
    setMessage(null);
  };
  const save = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const next = await api<HomeActionsInfo>('/api/home-assistant/actions', 'PUT', {
        power,
        automations: automations.map(({ key, saved, ...entry }) => entry),
      });
      setStored(next.power);
      setPower(next.power);
      setAutomations(withKeys(next.automations));
      setMessage({ text: i18n.t('Saved'), bad: false });
    } catch (err) {
      setMessage({ text: (err as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel>
      <Panel.Header>
        <Panel.Title>{i18n.t('Power and automations')}</Panel.Title>
      </Panel.Header>
      <form
        className="form home-actions"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <p className="dlg-hint">
          {i18n.t(
            'Adds buttons to the printers that call Home Assistant, where an automation switches a smart plug or does anything else. Webhooks work without the MQTT broker above.'
          )}
        </p>
        <p className="dlg-hint">
          {i18n.t(
            'Power sends ON or OFF to the topic, or a webhook with "action": "power_on" or "power_off". Who can use each button is set in Users → Permissions.'
          )}
        </p>
        {printers.map(({ id, name }) => (
          <fieldset key={id} disabled={busy}>
            <legend>{name}</legend>
            <label className="check">
              <input
                type="checkbox"
                checked={!!power[id]}
                onChange={(event) =>
                  setPlug(id, event.target.checked ? stored[id] || { via: 'webhook', target: '' } : null)
                }
              />{' '}
              {i18n.t('Turn on and off through Home Assistant')}
            </label>
            {power[id] && (
              <div className="form-row">
                <TargetFields
                  value={power[id]}
                  disabled={busy}
                  topic={`printer-hub/${id}/power`}
                  onChange={(next) => setPlug(id, { ...next, state: power[id].state })}
                />
              </div>
            )}
            {power[id] && (
              <SourceFields
                id={id}
                value={power[id].state}
                onChange={(state) => setPlug(id, { ...power[id], state })}
              />
            )}
            {automations
              .filter((entry) => entry.printer === id)
              .map((entry) => (
                <div className="home-automation" key={entry.key}>
                  <label>
                    {i18n.t('Button name')}{' '}
                    <input
                      value={entry.name}
                      required
                      maxLength={40}
                      onChange={(event) => change(entry.key, { name: event.target.value })}
                    />
                  </label>
                  <div className="form-row">
                    <TargetFields
                      value={entry}
                      disabled={busy}
                      topic={`printer-hub/${id}/automation`}
                      onChange={({ via, target, saved }) => change(entry.key, { via, target, saved })}
                    />
                  </div>
                  <Button
                    size="small"
                    aria-label={i18n.t('Remove {{name}}', { name: entry.name || i18n.t('Automation') })}
                    onClick={() => {
                      setAutomations((old) => old.filter((other) => other.key !== entry.key));
                      setMessage(null);
                    }}
                  >
                    {i18n.t('Remove')}
                  </Button>
                </div>
              ))}
            <Button
              size="small"
              onClick={() =>
                setAutomations((old) => [
                  ...old,
                  { key: `new-${Date.now()}-${old.length}`, name: '', printer: id, via: 'webhook', target: '' },
                ])
              }
            >
              {i18n.t('Add automation button')}
            </Button>
          </fieldset>
        ))}
        {!printers.length && <p className="dlg-hint">{i18n.t('No printers yet')}</p>}
        {message && (
          <p className={message.bad ? 'err' : 'dlg-hint'} role={message.bad ? 'alert' : 'status'}>
            {message.text}
          </p>
        )}
        {!!printers.length && (
          <div className="actions">
            <Button variant="primary" type="submit" disabled={busy}>
              {i18n.t('Save')}
            </Button>
          </div>
        )}
      </form>
    </Panel>
  );
}

export function HomeActionsPanel() {
  const [info, setInfo] = useState<HomeActionsInfo | null>(null),
    [printers, setPrinters] = useState<PrinterName[]>(() => window.PrinterDashboard?.list() || []),
    [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    api<HomeActionsInfo>('/api/home-assistant/actions')
      .then((next) => active && setInfo(next))
      .catch((err: Error) => active && setError(err.message));
    const update = (event: Event) => setPrinters((event as CustomEvent<PrinterName[]>).detail);
    window.addEventListener('hub:printers', update);
    return () => {
      active = false;
      window.removeEventListener('hub:printers', update);
    };
  }, []);
  return (
    <>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {info && <HomeActionsForm info={info} printers={printers} />}
    </>
  );
}

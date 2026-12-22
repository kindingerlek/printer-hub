import { useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { can } from '../permissions';
import type { User } from '../types';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';

export interface PowerPrinter {
  id: string;
  name: string;
  online: boolean;
  temps?: Record<string, { cur?: number; target?: number }>;
  job?: { file?: string } | null;
  // Set by the hub when Home Assistant buttons are configured (lib/home-actions.js).
  power?: { on: boolean; active: boolean; scheduled: boolean; error: string | null } | null;
  automations?: { id: string; name: string }[];
}

export function PowerOffDialog({
  printer,
  user,
  busy,
  error,
  onClose,
  onPick,
}: {
  printer: PowerPrinter;
  user: User | null;
  busy: boolean;
  error: string;
  onClose: () => void;
  onPick: (body: { action: 'off'; confirm: boolean } | { action: 'after-print' }) => void;
}) {
  // Kept from when it opened: a print that starts meanwhile must not turn an
  // answer about an idle printer into one about a running print.
  const [active] = useState(!!printer.power?.active);
  const hot = (printer.temps?.nozzle?.cur ?? 0) > 50,
    mayNow = !active || can(user, 'printers:power-off-active');
  return (
    <Modal titleId="power-title" onClose={onClose} busy={busy}>
      <Modal.Body>
        <h3 id="power-title">{i18n.t('Turn off {{name}}?', { name: printer.name })}</h3>
        <p className="dlg-hint">
          {active
            ? i18n.t('A print is running. Turning the printer off now ruins it and stops the cooling fans.')
            : hot
              ? i18n.t('The nozzle is still hot. Turning the printer off now also stops its cooling fan.')
              : i18n.t('Home Assistant will be asked to switch the power off.')}
        </p>
        {active && !mayNow && <p className="dlg-hint">{i18n.t('You can only turn it off after the print.')}</p>}
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
        <Modal.Actions>
          <Button variant="ghost" disabled={busy} onClick={onClose}>
            {i18n.t('Keep on')}
          </Button>
          {mayNow && (
            <Button variant="danger" disabled={busy} onClick={() => onPick({ action: 'off', confirm: active })}>
              {active ? i18n.t('Turn off now and lose the print') : i18n.t('Turn off now')}
            </Button>
          )}
          {printer.online && (active || hot) && (
            <Button variant="primary" disabled={busy} onClick={() => onPick({ action: 'after-print' })}>
              {active ? i18n.t('Turn off after the print') : i18n.t('Turn off once it cools')}
            </Button>
          )}
        </Modal.Actions>
      </Modal.Body>
    </Modal>
  );
}

// Power and automation buttons for a printer, on its card and its control page.
export function PowerControls({ printer, user }: { printer: PowerPrinter; user: User | null }) {
  const [busy, setBusy] = useState(false),
    [asking, setAsking] = useState(false),
    [message, setMessage] = useState({ text: '', bad: false });
  const { power, automations = [] } = printer,
    mayOff = !!power && can(user, 'printers:power-off'),
    shownAutomations = can(user, 'printers:automations') ? automations : [];
  const run = async (path: 'power' | 'automation', body: object, done = '') => {
    setBusy(true);
    setMessage({ text: '', bad: false });
    try {
      await api(`/api/printers/${encodeURIComponent(printer.id)}/${path}`, 'POST', body);
      setAsking(false);
      setMessage({ text: done, bad: false });
    } catch (err) {
      setMessage({ text: (err as Error).message, bad: true });
    } finally {
      setBusy(false);
    }
  };
  const on = !!power?.on,
    mayOn = !!power && can(user, 'printers:power-on'),
    showPower = mayOn || mayOff;
  if (!showPower && !power?.scheduled && !power?.error && !shownAutomations.length) return null;
  const sent = i18n.t('Sent to Home Assistant');
  return (
    <div className="power-controls">
      <div className="actions">
        {showPower && (
          <button
            type="button"
            className="switch power-switch"
            role="switch"
            aria-checked={on}
            aria-label={i18n.t('Printer power')}
            title={on ? i18n.t('Power is on. Click to turn it off.') : i18n.t('Power is off. Click to turn it on.')}
            disabled={busy || !(on ? mayOff : mayOn)}
            onClick={() => {
              if (!on) return void run('power', { action: 'on' }, sent);
              setMessage({ text: '', bad: false });
              setAsking(true);
            }}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3v9M6.6 6.6a7.6 7.6 0 1 0 10.8 0" />
            </svg>
            <span className="switch-track" aria-hidden="true" />
          </button>
        )}
        {shownAutomations.map(({ id, name }) => (
          <Button key={id} variant="ghost" disabled={busy} onClick={() => void run('automation', { id }, sent)}>
            {name}
          </Button>
        ))}
      </div>
      {power?.scheduled && (
        <p className="dlg-hint power-scheduled">
          {power.active
            ? i18n.t('Turns off after the print, once the nozzle cools.')
            : i18n.t('Turns off once the nozzle cools.')}{' '}
          {mayOff && (
            <Button size="small" disabled={busy} onClick={() => void run('power', { action: 'keep-on' })}>
              {i18n.t('Keep on')}
            </Button>
          )}
        </p>
      )}
      {power?.error && <p className="err">{i18n.t(power.error)}</p>}
      {message.text && !asking && (
        <p className={message.bad ? 'err' : 'dlg-hint'} role={message.bad ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
      {asking && (
        <PowerOffDialog
          printer={printer}
          user={user}
          busy={busy}
          error={message.bad ? message.text : ''}
          onClose={() => setAsking(false)}
          onPick={(body) => void run('power', body, body.action === 'off' ? sent : '')}
        />
      )}
    </div>
  );
}

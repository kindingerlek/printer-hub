import { useState, type ReactNode } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { can } from '../permissions';
import type { User } from '../types';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { DeviceIcon } from './DeviceButtons';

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

// Every button for a printer, on its card and its control page: first the ones
// for the device, starting with power, then the print's own (`actions`), which
// come and go. Automations and messages from Home Assistant go below.
export function PowerControls({
  printer,
  user,
  actions,
  children,
}: {
  printer: PowerPrinter;
  user: User | null;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  const [busy, setBusy] = useState(false),
    [asking, setAsking] = useState(false),
    [error, setError] = useState('');
  const { power, automations = [] } = printer,
    mayOff = !!power && can(user, 'printers:power-off'),
    shownAutomations = can(user, 'printers:automations') ? automations : [];
  const run = async (path: 'power' | 'automation', body: object) => {
    setBusy(true);
    setError('');
    try {
      await api(`/api/printers/${encodeURIComponent(printer.id)}/${path}`, 'POST', body);
      setAsking(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const on = !!power?.on,
    mayOn = !!power && can(user, 'printers:power-on'),
    showPower = mayOn || mayOff;
  return (
    <>
      <div className="printer-actions">
        <div className="device-actions">
          {showPower && (
            <button
              type="button"
              className="device-btn act-power"
              role="switch"
              aria-checked={on}
              aria-label={i18n.t('Printer power')}
              title={on ? i18n.t('Power is on. Click to turn it off.') : i18n.t('Power is off. Click to turn it on.')}
              disabled={busy || !(on ? mayOff : mayOn)}
              onClick={() => {
                if (!on) return void run('power', { action: 'on' });
                setError('');
                setAsking(true);
              }}
            >
              <DeviceIcon name="power" />
            </button>
          )}
          {children}
        </div>
        <div className="actions">{actions}</div>
      </div>
      {!!shownAutomations.length && (
        <div className="actions">
          {shownAutomations.map(({ id, name }) => (
            <Button key={id} variant="ghost" disabled={busy} onClick={() => void run('automation', { id })}>
              {name}
            </Button>
          ))}
        </div>
      )}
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
      {error && !asking && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {asking && (
        <PowerOffDialog
          printer={printer}
          user={user}
          busy={busy}
          error={error}
          onClose={() => setAsking(false)}
          onPick={(body) => void run('power', body)}
        />
      )}
    </>
  );
}

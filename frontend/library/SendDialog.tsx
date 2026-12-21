import i18n from '../i18n';
import { useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import type { LibraryItem, Printer } from './types';

export const fit = (item: LibraryItem, id: string) => item.fits?.[id] || { ok: true, unknown: true };
export function suggested(item: LibraryItem, printers: Printer[]) {
  const model = (item.printerModel || '').toLowerCase();
  return (
    printers.find((p) => fit(item, p.id).ok && !fit(item, p.id).unknown) ||
    printers.find(
      (p) =>
        model &&
        p.model &&
        (model.includes(p.model.toLowerCase()) || p.model.toLowerCase().includes(model)) &&
        fit(item, p.id).ok
    ) ||
    printers.find((p) => model.includes('kobra') && p.type === 'anycubic' && fit(item, p.id).ok) ||
    printers.find(
      (p) =>
        (model.includes('flashforge') || model.includes('adventurer')) && p.type === 'flashforge' && fit(item, p.id).ok
    ) ||
    printers.find((p) => fit(item, p.id).ok)
  );
}
export const canSend = (item: LibraryItem, printer?: Printer) =>
  !!printer && fit(item, printer.id).ok && printer.online && !!printer.capabilities?.files;
export const canPrint = (item: LibraryItem, printer?: Printer) =>
  canSend(item, printer) && ['idle', 'completed'].includes(printer!.status);

// Copies the file to a printer if needed. With `print`, the print dialog follows.
export async function sendItem(item: LibraryItem, printer: Printer, print: boolean) {
  if (!print || !(item.sentTo || []).includes(printer.id))
    await api(`/api/library/${encodeURIComponent(item.id)}/send`, 'POST', { printerId: printer.id });
}

export function SendDialog({
  item,
  printers,
  close,
  sent,
}: {
  item: LibraryItem;
  printers: Printer[];
  close: () => void;
  sent: (printer: Printer, print: boolean) => void;
}) {
  const [selected, setSelected] = useState(() => suggested(item, printers)?.id || ''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const printer = printers.find((entry) => entry.id === selected);
  const send = async (print: boolean) => {
    if (!printer) return;
    setBusy(true);
    setError('');
    try {
      await sendItem(item, printer, print);
      close();
      sent(printer, print);
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <Modal titleId="lib-send-title" onClose={close} busy={busy}>
      <Modal.Body className="form">
        <h3 id="lib-send-title">{i18n.t('Choose a printer')}</h3>
        <p className="dlg-hint">{item.name}</p>
        <div className="lib-printers" role="radiogroup" aria-labelledby="lib-send-title">
          {printers.map((entry) => {
            const fits = fit(item, entry.id);
            return (
              <label key={entry.id} className="check" title={fits.reason || ''}>
                <input
                  type="radio"
                  name="printer"
                  checked={selected === entry.id}
                  disabled={!fits.ok || busy}
                  onChange={() => setSelected(entry.id)}
                />
                <span>
                  {fits.ok ? entry.name : i18n.t('{{name}} (sliced for another printer)', { name: entry.name })}
                  {fits.ok && !canPrint(item, entry) && (
                    <span className="lib-sub">
                      {!entry.online
                        ? i18n.t('Printer offline')
                        : canSend(item, entry)
                          ? i18n.t('Busy: the file can be sent, but not printed now')
                          : i18n.t('This printer can’t receive files')}
                    </span>
                  )}
                </span>
              </label>
            );
          })}
        </div>
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
        <Modal.Actions>
          <Button variant="ghost" disabled={busy} onClick={close}>
            {i18n.t('Cancel')}
          </Button>
          <Button disabled={busy || !canSend(item, printer)} onClick={() => void send(false)}>
            {i18n.t('Only send')}
          </Button>
          <Button variant="primary" disabled={busy || !canPrint(item, printer)} onClick={() => void send(true)}>
            {busy ? i18n.t('Sending…') : i18n.t('Print…')}
          </Button>
        </Modal.Actions>
      </Modal.Body>
    </Modal>
  );
}

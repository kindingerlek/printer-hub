import i18n from '../i18n';
import { useState } from 'react';
import { api } from '../api';
import { may } from '../permissions';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import type { PrintTarget } from '../printing/PrintDialog';
import type { RequestItem } from '../types';

interface Printer {
  id: string;
  name: string;
  online: boolean;
  status: string;
  capabilities?: { files?: boolean };
}
const free = (printer: Printer) => printer.online && ['idle', 'completed'].includes(printer.status);

// Starts a queued request: pick the printer, then the usual print dialog.
export function PrintRequestButton({ request, disabled }: { request: RequestItem; disabled?: boolean }) {
  const [printers, setPrinters] = useState<Printer[] | null>(null),
    [selected, setSelected] = useState(''),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  if (!may('print:start')) return null;
  const titleId = `print-request-${request.id}`;
  const close = () => {
    setPrinters(null);
    setError('');
  };
  const print = (printer: Printer) => {
    close();
    const detail: PrintTarget = {
      printerId: printer.id,
      printerName: printer.name,
      file: request.fileName,
      libraryItem: null,
      queued: { id: request.id, version: request.version, title: request.title },
    };
    setTimeout(() => window.dispatchEvent(new CustomEvent('hub:open-print', { detail })), 0);
  };
  const open = async () => {
    setBusy(true);
    setError('');
    try {
      const list = (await api<Printer[]>('/api/printers')).filter((printer) => printer.capabilities?.files !== false);
      if (list.length === 1 && free(list[0])) return print(list[0]);
      setSelected(list.find(free)?.id || '');
      setPrinters(list);
    } catch (err) {
      setError((err as Error).message);
      setPrinters([]);
    } finally {
      setBusy(false);
    }
  };
  const chosen = printers?.find((printer) => printer.id === selected);
  return (
    <>
      <Button
        size="small"
        disabled={disabled || busy}
        aria-label={i18n.t('Print {{name}}', { name: request.title })}
        onClick={() => void open()}
      >
        {i18n.t('Print…')}
      </Button>
      {printers && (
        <Modal titleId={titleId} onClose={close}>
          <Modal.Body className="form">
            <h3 id={titleId}>{i18n.t('Choose a printer')}</h3>
            <p className="dlg-hint">{request.title}</p>
            <div className="lib-printers" role="radiogroup" aria-labelledby={titleId}>
              {printers.map((printer) => (
                <label key={printer.id} className="check">
                  <input
                    type="radio"
                    name={titleId}
                    checked={selected === printer.id}
                    disabled={!free(printer)}
                    onChange={() => setSelected(printer.id)}
                  />
                  <span>
                    {printer.name}
                    {!free(printer) && (
                      <span className="lib-sub">{i18n.t(printer.online ? 'Printer busy' : 'Printer offline')}</span>
                    )}
                  </span>
                </label>
              ))}
            </div>
            {!printers.length && !error && <p className="dlg-hint">{i18n.t('No printers yet.')}</p>}
            {error && (
              <p className="err" role="alert">
                {error}
              </p>
            )}
            <Modal.Actions>
              <Button variant="ghost" onClick={close}>
                {i18n.t('Cancel')}
              </Button>
              <Button variant="primary" disabled={!chosen} onClick={() => chosen && print(chosen)}>
                {i18n.t('Continue')}
              </Button>
            </Modal.Actions>
          </Modal.Body>
        </Modal>
      )}
    </>
  );
}

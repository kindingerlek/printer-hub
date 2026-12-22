import i18n from '../i18n';
import { useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import type { Job, JobPrinter } from './model';

export function PastPrintDialog({
  jobs,
  printers,
  close,
  added,
}: {
  jobs: Job[];
  printers: JobPrinter[];
  close: () => void;
  added: (message: string) => void;
}) {
  const [quantity, setQuantity] = useState('1'),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const known = [...new Map(jobs.map((job) => [job.item.toLowerCase(), job.item])).values()];
  return (
    <Modal full titleId="past-title" onClose={close} busy={busy}>
      <Modal.Body className="form">
        <h3 id="past-title">{i18n.t('Add past prints')}</h3>
        <p className="dlg-hint">
          {i18n.t('For prints made before the hub was logging. Each plate becomes one completed job.')}
        </p>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const data = Object.fromEntries(new FormData(event.currentTarget));
            data.date = data.date ? `${data.date}T12:00:00` : '';
            setBusy(true);
            setError('');
            try {
              await api('/api/jobs', 'POST', data);
              added(i18n.t('Added {{plates}} × {{file}}', { plates: data.plates, file: data.file }));
              close();
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          <label>
            {i18n.t('Item or file name')}{' '}
            <input
              name="file"
              list="known-items"
              required
              autoComplete="off"
              onChange={(event) => {
                const hit = jobs.find(
                  (job) => job.item.toLowerCase() === event.target.value.trim().toLowerCase() && job.quantitySet
                );
                if (hit) setQuantity(String(hit.quantity));
              }}
            />
            <datalist id="known-items">
              {known.map((item) => (
                <option key={item} value={item} />
              ))}
            </datalist>
          </label>
          <div className="form-row">
            <label>
              {i18n.t('Plates printed')} <input name="plates" type="number" min="1" defaultValue="1" required />
            </label>
            <label>
              {i18n.t('Items per plate')}{' '}
              <input
                name="quantity"
                type="number"
                min="0"
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
                required
              />
            </label>
          </div>
          <div className="form-row">
            <label>
              {i18n.t('Hours per plate')} <input name="hours" type="number" min="0" step="0.1" defaultValue="0" />
            </label>
            <label>
              {i18n.t('Date')} <input name="date" type="date" defaultValue={new Date().toISOString().slice(0, 10)} />
            </label>
          </div>
          <label>
            {i18n.t('Printer')}{' '}
            <select name="printerId">
              <option value="">{i18n.t('Not specified')}</option>
              {printers.map((printer) => (
                <option key={printer.id} value={printer.id}>
                  {printer.name}
                </option>
              ))}
            </select>
          </label>
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <Modal.Actions>
            <Button variant="ghost" disabled={busy} onClick={close}>
              {i18n.t('Cancel')}
            </Button>
            <Button variant="primary" type="submit" disabled={busy}>
              {i18n.t('Add')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}

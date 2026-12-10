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
    <Modal titleId="past-title" onClose={close} busy={busy}>
      <Modal.Body className="form">
        <h3 id="past-title">Add past prints</h3>
        <p className="dlg-hint">For prints made before the hub was logging. Each plate becomes one completed job.</p>
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            const data = Object.fromEntries(new FormData(event.currentTarget));
            data.date = data.date ? `${data.date}T12:00:00` : '';
            setBusy(true);
            setError('');
            try {
              await api('/api/jobs', 'POST', data);
              added(`Added ${data.plates} × ${data.file}`);
              close();
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          <label>
            Item or file name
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
              Plates printed
              <input name="plates" type="number" min="1" defaultValue="1" required />
            </label>
            <label>
              Items per plate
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
              Hours per plate
              <input name="hours" type="number" min="0" step="0.1" defaultValue="0" />
            </label>
            <label>
              Date
              <input name="date" type="date" defaultValue={new Date().toISOString().slice(0, 10)} />
            </label>
          </div>
          <label>
            Printer
            <select name="printerId">
              <option value="">Not specified</option>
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
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={busy}>
              Add
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}

import { FileDrop } from '../components/FileDrop';
import { PersonSelect } from '../components/PersonSelect';
import { useRef, useState } from 'react';
import i18n from '../i18n';
import { categoryName } from '../finance/labels';
import { api } from '../api';
import { useCurrency } from '../currency';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { CostFields, costsBody, costsTotal, emptyCosts, wrongCosts } from './CostFields';
import { newRequestId, parseHours } from './model';
import type { MaintenanceRecord, Overview, Plan } from './model';

export const ACCEPT = 'image/png,image/jpeg,image/webp,application/pdf';
export async function uploadFile(record: string, file: File) {
  const response = await fetch(
    `/api/maintenance/records/${encodeURIComponent(record)}/files?name=${encodeURIComponent(file.name)}`,
    { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file }
  );
  const data = await response.json().catch(() => ({}));
  if (!response.ok)
    throw new Error(
      data.error ? i18n.t(data.error) : i18n.t('Request failed ({{status}})', { status: response.status })
    );
  return data as MaintenanceRecord;
}

// Completes a plan, or records maintenance that wasn't planned.
export function RecordDialog({
  overview,
  plan,
  printer: initialPrinter,
  close,
  saved,
}: {
  overview: Overview;
  plan?: Plan;
  printer?: string;
  close: () => void;
  saved: (record: MaintenanceRecord) => void;
}) {
  useCurrency();
  const [printer, setPrinter] = useState(plan?.printer || initialPrinter || overview.printers[0]?.id || '');
  const [costs, setCosts] = useState(emptyCosts);
  const [share, setShare] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<{ key: string; id: string } | null>(null);
  const target = overview.printers.find((p) => p.id === printer);
  const total = costsTotal(costs);
  const canShare = !!overview.partners?.length && !!target?.shared;
  return (
    <Modal full className="wide" titleId="record-title" onClose={close} busy={busy}>
      <Modal.Body className="finance-dialog-content">
        <Modal.Header className="finance-dialog-head">
          <div>
            <h3 id="record-title">{i18n.t(plan ? 'Complete maintenance' : 'Record maintenance')}</h3>
            {plan && (
              <p className="finance-caption">
                {plan.title} · {plan.printerName}
              </p>
            )}
          </div>
          <Button variant="ghost" size="small" onClick={close} disabled={busy} aria-label={i18n.t('Close')}>
            ✕
          </Button>
        </Modal.Header>
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (wrongCosts(costs)) return setError(i18n.t('Check the amounts'));
            const form = new FormData(e.currentTarget);
            const hours = String(form.get('hours') || '');
            const body = {
              ...(plan ? { revision: plan.revision } : { printer, title: form.get('title') }),
              doneOn: form.get('doneOn'),
              hours: hours.trim() ? parseHours(hours) : null,
              notes: form.get('notes'),
              ...costsBody(costs),
              share:
                share && canShare && total ? { paidBy: form.get('paidBy'), categoryId: form.get('categoryId') } : null,
            };
            // The same answers sent again are the same record.
            const key = JSON.stringify(body);
            if (request.current?.key !== key) request.current = { key, id: newRequestId() };
            setBusy(true);
            setError('');
            let record: MaintenanceRecord;
            try {
              record = await api<MaintenanceRecord>(
                plan ? `/api/maintenance/plans/${plan.id}/complete` : '/api/maintenance/records',
                'POST',
                { ...body, requestId: request.current.id }
              );
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
              return;
            }
            const failed: string[] = [];
            for (const file of files) {
              try {
                record = await uploadFile(record.id, file);
              } catch (err) {
                failed.push(`${file.name}: ${(err as Error).message}`);
              }
            }
            const message = failed.length
              ? i18n.t('Maintenance recorded, but some files were not attached: {{files}}', {
                  files: failed.join('; '),
                })
              : i18n.t('Maintenance recorded');
            window.dispatchEvent(new CustomEvent('hub:toast', { detail: { message, bad: !!failed.length } }));
            saved(record);
          }}
        >
          {!plan && (
            <div className="form-row">
              <label>
                {i18n.t('What was done')}
                <input name="title" required maxLength={120} autoFocus />
              </label>
              <label>
                {i18n.t('Printer')}
                <select value={printer} onChange={(e) => setPrinter(e.target.value)} required>
                  {overview.printers.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <div className="form-row">
            <label>
              {i18n.t('Done on')}
              <input name="doneOn" type="date" defaultValue={overview.today} max={overview.today} required />
            </label>
            <label>
              {i18n.t('Hour meter')}
              <input name="hours" inputMode="decimal" placeholder={target ? String(target.hours) : ''} />
            </label>
          </div>
          <label>
            {i18n.t('Notes')}
            <textarea name="notes" rows={3} maxLength={4000} />
          </label>
          <fieldset className="maintenance-set">
            <legend>{i18n.t('Parts and costs (optional)')}</legend>
            <CostFields costs={costs} change={setCosts} />
            {!!total && canShare && (
              <label className="check">
                <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
                {i18n.t('Share this cost between the owners in the statement')}
              </label>
            )}
            {!!total && !canShare && overview.partners && (
              <p className="finance-caption">
                {i18n.t('Kept on this record only. To share costs, set the printer shares in the statement.')}
              </p>
            )}
            {!!total && canShare && share && (
              <div className="form-row">
                <label>
                  {i18n.t('Paid by')}
                  <PersonSelect name="paidBy" required defaultValue="">
                    <option value="" disabled>
                      —
                    </option>
                    {overview.partners?.map((p) => (
                      <option data-person-name={p.username} data-person-id={p.id} key={p.id} value={p.id}>
                        {p.username}
                      </option>
                    ))}
                  </PersonSelect>
                </label>
                <label>
                  {i18n.t('Category')}
                  <select
                    name="categoryId"
                    required
                    defaultValue={
                      overview.categories?.some((c) => c.id === 'preventive') && plan
                        ? 'preventive'
                        : overview.categories?.[0]?.id
                    }
                  >
                    {overview.categories?.map((c) => (
                      <option key={c.id} value={c.id}>
                        {categoryName(c.name)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </fieldset>
          <FileDrop
            multiple
            limit={10}
            hint={i18n.t('Photos and receipts') + ' · ' + i18n.t('Up to 10 images or PDFs, 10 MB each.')}
            accept={ACCEPT}
            previewModel={false}
            disabled={busy}
            onChange={setFiles}
          />
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <Modal.Actions>
            <Button onClick={close} disabled={busy}>
              {i18n.t('Cancel')}
            </Button>
            <Button variant="primary" type="submit" disabled={busy || !printer}>
              {i18n.t(plan ? 'Complete' : 'Save')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}

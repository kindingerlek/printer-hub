import { Person } from '../components/Avatar';
import { useEffect, useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { may } from '../permissions';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { Panel } from '../components/Panel';
import { formatHours, parseHours } from './model';
import type { Printer } from './model';

type Entry = {
  id: number;
  kind: 'reading' | 'adjustment' | 'log';
  hours: number;
  totalHours: number;
  reason: string;
  actorId?: string;
  actor: string;
  at: number;
};
const kinds = { reading: 'Meter reading', adjustment: 'Adjustment', log: 'Print deleted from the job log' };

function MeterDialog({ printer, close }: { printer: Printer; close: () => void }) {
  const [data, setData] = useState<{ hours: number; entries: Entry[] }>();
  const [kind, setKind] = useState<'reading' | 'adjustment'>('adjustment');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const path = `/api/maintenance/meter/${encodeURIComponent(printer.id)}`;
  useEffect(() => {
    let active = true;
    api<{ hours: number; entries: Entry[] }>(path)
      .then((d) => active && setData(d))
      .catch((e: Error) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [path]);
  return (
    <Modal className="wide" titleId="meter-title" onClose={close} busy={busy}>
      <Modal.Body className="finance-dialog-content">
        <Modal.Header className="finance-dialog-head">
          <div>
            <h3 id="meter-title">{i18n.t('Hour meter')}</h3>
            <p className="finance-caption">
              {printer.name} · {formatHours(data?.hours ?? printer.hours)}
            </p>
          </div>
          <Button variant="ghost" size="small" onClick={close} disabled={busy} aria-label={i18n.t('Close')}>
            ✕
          </Button>
        </Modal.Header>
        <p className="finance-caption">
          {i18n.t('Counts every print the hub watched, also failed and cancelled ones, plus the entries below.')}
        </p>
        {may('maintenance:manage') && (
          <form
            className="form"
            onSubmit={async (e) => {
              e.preventDefault();
              const element = e.currentTarget;
              const form = new FormData(element);
              setBusy(true);
              setError('');
              try {
                setData(
                  await api(path, 'POST', {
                    kind,
                    hours: parseHours(String(form.get('hours'))),
                    reason: form.get('reason'),
                  })
                );
                element.reset();
              } catch (err) {
                setError((err as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            <div className="form-row">
              <label>
                {i18n.t('Entry')}
                <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
                  <option value="adjustment">{i18n.t('Add or subtract hours')}</option>
                  <option value="reading">{i18n.t('Set the current total')}</option>
                </select>
              </label>
              <label>
                {i18n.t('Hours')}
                <input
                  name="hours"
                  required
                  inputMode="text"
                  pattern="[+\-]?\d+([.,]\d+)?"
                  placeholder={kind === 'reading' ? '850' : '+2'}
                />
              </label>
            </div>
            <label>
              {i18n.t('Reason')}
              <input name="reason" required maxLength={300} />
            </label>
            <div>
              <Button variant="primary" type="submit" disabled={busy}>
                {i18n.t('Save')}
              </Button>
            </div>
          </form>
        )}
        {error && (
          <p className="err" role="alert">
            {error}
          </p>
        )}
        {!!data?.entries.length && (
          <ul className="maintenance-history">
            {data.entries.map((entry) => (
              <li key={entry.id}>
                <span>
                  <strong>
                    {entry.hours > 0 ? '+' : ''}
                    {formatHours(entry.hours)}
                  </strong>{' '}
                  → {formatHours(entry.totalHours)} · {i18n.t(kinds[entry.kind])} · {entry.reason}
                  <small className="finance-entry-id">
                    <Person name={entry.actor} id={entry.actorId} /> ·{' '}
                    {new Date(entry.at).toLocaleString(i18n.language)}
                  </small>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Modal.Body>
    </Modal>
  );
}

export function MeterPanel({ printers }: { printers: Printer[] }) {
  const [open, setOpen] = useState<Printer>();
  return (
    <Panel>
      <Panel.Header>
        <Panel.Title>{i18n.t('Hour meters')}</Panel.Title>
      </Panel.Header>
      {printers.map((p) => (
        <div className="finance-debt-row" key={p.id}>
          <span>{p.name}</span>
          <span>
            <strong>{formatHours(p.hours)}</strong>{' '}
            <Button
              size="small"
              variant="ghost"
              onClick={() => setOpen(p)}
              aria-label={i18n.t('Hour meter entries of {{printer}}', { printer: p.name })}
            >
              {i18n.t('Entries')}
            </Button>
          </span>
        </div>
      ))}
      {open && <MeterDialog printer={open} close={() => setOpen(undefined)} />}
    </Panel>
  );
}

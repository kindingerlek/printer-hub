import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { allPrinters } from '../../lib/permissions';
import { currentUser, may } from '../permissions';
import { Button } from '../components/Button';
import { askConfirm } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { CurrencySettings } from './CurrencySettings';
import { EnergyTariffSettings } from './EnergyTariffSettings';

type Field = { key: string; type: string; label: string; required?: boolean; placeholder?: string; help?: string };
type Profile = { vendor: string; machine: string };
type PrinterType = { type: string; label: string; help?: string; fields: Field[]; slicer?: Profile };
type Machine = { vendor: string; machines: string[] };
type Config = {
  id: string;
  name: string;
  type: string;
  host?: string;
  modelMatch?: string;
  timelapse?: boolean;
  timelapseEvery?: { layers?: number; seconds?: number };
  timelapseLength?: number;
  slicer?: Profile | null;
  [key: string]: unknown;
};
const labels: Record<string, string> = {
  offline: 'Offline',
  idle: 'Ready',
  preparing: 'Preparing',
  heating: 'Heating',
  printing: 'Printing',
  pausing: 'Pausing',
  paused: 'Paused',
  cancelling: 'Cancelling',
  completed: 'Done',
  busy: 'Busy',
  error: 'Error',
};

export function PrinterDialog({
  printer,
  types,
  machines,
  close,
  saved,
}: {
  printer: Config | null;
  types: PrinterType[];
  machines: Machine[] | null;
  close: () => void;
  saved: (message: string) => void;
}) {
  const [type, setType] = useState(printer?.type || types[0]?.type || ''),
    selectedType = types.find((entry) => entry.type === type);
  const initialProfile = printer?.slicer || selectedType?.slicer || null;
  const [vendor, setVendor] = useState(initialProfile?.vendor || ''),
    [machine, setMachine] = useState(initialProfile?.machine || ''),
    [timelapse, setTimelapse] = useState(printer?.timelapse !== false),
    [advanced, setAdvanced] = useState(!!printer?.modelMatch),
    [busy, setBusy] = useState(false),
    [result, setResult] = useState(''),
    [ok, setOk] = useState(false);
  const every = printer?.timelapseEvery?.seconds
    ? `seconds:${printer.timelapseEvery.seconds}`
    : `layers:${printer?.timelapseEvery?.layers || 1}`;
  const frameOptions = [
    ['layers:1', 'Every layer'],
    ['layers:2', 'Every 2 layers'],
    ['layers:5', 'Every 5 layers'],
    ['layers:10', 'Every 10 layers'],
    ['seconds:30', 'Every 30 seconds'],
    ['seconds:60', 'Every minute'],
    ['seconds:300', 'Every 5 minutes'],
  ];
  const lengthOptions = [
    ['0', 'Automatic'],
    ['15', '15 seconds'],
    ['30', '30 seconds'],
    ['60', '1 minute'],
    ['120', '2 minutes'],
  ];
  if (!frameOptions.some(([value]) => value === every))
    frameOptions.push([
      every,
      every.startsWith('seconds:')
        ? i18n.t('Every {{count}} seconds', { count: every.split(':')[1] })
        : i18n.t('Every {{count}} layers', { count: every.split(':')[1] }),
    ]);
  const length = String(printer?.timelapseLength || 0);
  if (!lengthOptions.some(([value]) => value === length))
    lengthOptions.push([length, i18n.t('{{count}} seconds', { count: length })]);
  const list = machines?.find((entry) => entry.vendor === vendor)?.machines || [];
  function changeVendor(value: string, chosen?: string) {
    const options = machines?.find((entry) => entry.vendor === value)?.machines || [];
    setVendor(value);
    setMachine(
      chosen && options.includes(chosen) ? chosen : options.find((entry) => /\b0\.4\b/.test(entry)) || options[0] || ''
    );
  }
  function values(form: HTMLFormElement) {
    const data = new FormData(form),
      [unit, n] = String(data.get('every')).split(':');
    const body: Record<string, unknown> = {
      type,
      name: String(data.get('name') || '').trim(),
      modelMatch: String(data.get('modelMatch') || '').trim(),
      timelapse,
      timelapseEvery: { [unit]: Number(n) },
      timelapseLength: Number(data.get('length')),
    };
    for (const field of selectedType?.fields || [])
      body[field.key] = field.type === 'checkbox' ? data.has(field.key) : String(data.get(field.key) || '').trim();
    if (machines) body.slicer = vendor ? { vendor, machine } : null;
    if (printer) body.id = printer.id;
    return body;
  }
  return (
    <Modal
      titleId="printer-settings-title"
      onClose={close}
      busy={busy}
      className="wide printer-settings-dialog"
      full
      closeOnBackdrop
    >
      <Modal.Body className="form printer-settings-content">
        <Modal.Header className="printer-settings-header">
          <h3 id="printer-settings-title">
            {printer ? i18n.t('Edit {{name}}', { name: printer.name }) : i18n.t('Add a printer')}
          </h3>
        </Modal.Header>
        <form
          className="printer-settings-form"
          noValidate
          onSubmit={async (event) => {
            event.preventDefault();
            const body = values(event.currentTarget);
            setBusy(true);
            setResult('');
            try {
              await api(
                printer ? `/api/printer-setup/${encodeURIComponent(printer.id)}` : '/api/printer-setup',
                printer ? 'PATCH' : 'POST',
                body
              );
              saved(`${printer ? i18n.t('Saved') : i18n.t('Added')} ${body.name}`);
              close();
            } catch (err) {
              setOk(false);
              setResult((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <section className="ps-section" aria-labelledby="ps-connection-title">
            <h4 id="ps-connection-title">{i18n.t('Printer details')}</h4>
            <div className="ps-field">
              <label>
                {i18n.t('Type')}{' '}
                <select
                  value={type}
                  disabled={!!printer || busy}
                  onChange={(event) => {
                    const value = event.target.value;
                    setType(value);
                    const profile = types.find((entry) => entry.type === value)?.slicer;
                    changeVendor(profile?.vendor || '', profile?.machine);
                  }}
                >
                  {types.map((entry) => (
                    <option key={entry.type} value={entry.type}>
                      {i18n.t(entry.label)}
                    </option>
                  ))}
                </select>
              </label>
              {selectedType?.help && <p className="dlg-hint">{i18n.t(selectedType.help)}</p>}
            </div>
            <label>
              {i18n.t('Name')}{' '}
              <input
                name="name"
                maxLength={40}
                required
                placeholder={i18n.t('e.g. Voron 2.4')}
                defaultValue={printer?.name || ''}
                autoFocus
              />
            </label>
            <div className="form" key={type}>
              {selectedType?.fields.map((field) =>
                field.type === 'checkbox' ? (
                  <label key={field.key} className="check">
                    <input type="checkbox" name={field.key} defaultChecked={!!printer?.[field.key]} />
                    {i18n.t(field.label)}
                  </label>
                ) : (
                  <div className="ps-field" key={field.key}>
                    <label>
                      {i18n.t(field.label)}
                      {field.required ? '' : ` (${i18n.t('optional')})`}
                      <input
                        name={field.key}
                        type={field.type === 'password' ? 'password' : 'text'}
                        defaultValue={field.type === 'password' ? '' : String(printer?.[field.key] ?? '')}
                        placeholder={
                          field.type === 'password' && printer?.[`${field.key}Set`]
                            ? i18n.t('Saved — leave empty to keep it')
                            : field.placeholder || ''
                        }
                        autoComplete={field.type === 'password' ? 'new-password' : 'off'}
                        spellCheck={false}
                        required={!!field.required && !(field.type === 'password' && printer?.[`${field.key}Set`])}
                      />
                    </label>
                    {field.help && <p className="dlg-hint">{i18n.t(field.help)}</p>}
                  </div>
                )
              )}
            </div>
          </section>
          <section className="ps-section" aria-labelledby="ps-timelapse-title">
            <h4 id="ps-timelapse-title">{i18n.t('Timelapse')}</h4>
            <label className="check">
              <input type="checkbox" checked={timelapse} onChange={(event) => setTimelapse(event.target.checked)} />{' '}
              {i18n.t('Record a timelapse of every print (printers with a camera)')}
            </label>
            <div className="form" hidden={!timelapse}>
              <div className="form-row">
                <label>
                  {i18n.t('Take a frame')}{' '}
                  <select name="every" defaultValue={every}>
                    {frameOptions.map(([value, label]) => (
                      <option key={value} value={value}>
                        {i18n.t(label)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {i18n.t('Video length')}{' '}
                  <select name="length" defaultValue={length}>
                    {lengthOptions.map(([value, label]) => (
                      <option key={value} value={value}>
                        {i18n.t(label)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <p className="dlg-hint">
                {i18n.t(
                  'Automatic is 10 seconds plus 5 per hour printed. A video can only be as long as its frames allow. Changes also apply to a print already running, but not to finished videos.'
                )}
              </p>
            </div>
          </section>
          <fieldset className="ps-slicer">
            <legend>{i18n.t('Slice with')}</legend>
            <div className="form-row">
              <label>
                {i18n.t('Brand')}{' '}
                <select value={vendor} disabled={!machines} onChange={(event) => changeVendor(event.target.value)}>
                  <option value="">{i18n.t('Don’t slice for this printer')}</option>
                  {machines?.map((entry) => (
                    <option key={entry.vendor} value={entry.vendor}>
                      {entry.vendor}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {i18n.t('OrcaSlicer printer')}{' '}
                <select value={machine} disabled={!list.length} onChange={(event) => setMachine(event.target.value)}>
                  {list.map((entry) => (
                    <option key={entry} value={entry}>
                      {entry}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="dlg-hint">
              {machines
                ? i18n.t('The OrcaSlicer profile used when you slice models for this printer. Pick the closest match.')
                : i18n.t('The slicer isn’t running, so the profile can’t be picked now. You can set it later.')}
            </p>
          </fieldset>
          <details className="ps-advanced" open={advanced} onToggle={(event) => setAdvanced(event.currentTarget.open)}>
            <summary>{i18n.t('Advanced')}</summary>
            <label>
              {i18n.t('Sliced-file check')}{' '}
              <input
                name="modelMatch"
                placeholder={i18n.t('e.g. voron|v2.4')}
                spellCheck={false}
                defaultValue={printer?.modelMatch || ''}
              />
            </label>
            <p className="dlg-hint">
              {i18n.t(
                'A pattern matched against the printer name in a G-code file’s header. Files that don’t match are refused. Leave empty to skip the check.'
              )}
            </p>
          </details>
          {result && (
            <p className={`ps-result ${ok ? 'ok' : 'bad'}`} role="status">
              {result}
            </p>
          )}
          <Modal.Actions>
            {printer && (
              <Button
                variant="ghost"
                className="danger"
                disabled={busy}
                onClick={async () => {
                  if (
                    !(await askConfirm({
                      message: i18n.t('Remove {{name}}? Its job history and filament rolls stay in the log.', {
                        name: printer.name,
                      }),
                      action: i18n.t('Remove'),
                      danger: true,
                    }))
                  )
                    return;
                  setBusy(true);
                  try {
                    await api(`/api/printer-setup/${encodeURIComponent(printer.id)}`, 'DELETE');
                    saved(i18n.t('Removed {{name}}', { name: printer.name }));
                    close();
                  } catch (err) {
                    setOk(false);
                    setResult((err as Error).message);
                    setBusy(false);
                  }
                }}
              >
                {i18n.t('Remove')}
              </Button>
            )}
            <span className="grow" />
            <Button
              disabled={busy}
              onClick={async (event) => {
                const form = event.currentTarget.closest('form');
                if (!form) return;
                setBusy(true);
                setOk(true);
                setResult(i18n.t('Connecting… (up to 10 seconds)'));
                try {
                  const answer = await api<{
                    ok: boolean;
                    model?: string;
                    firmware?: string;
                    status?: string;
                    error?: string;
                  }>('/api/printer-setup/test', 'POST', values(form));
                  setOk(answer.ok);
                  setResult(
                    answer.ok
                      ? `Connected: ${[answer.model, answer.firmware, labels[answer.status || ''] || answer.status].filter(Boolean).join(' · ')}`
                      : i18n.t('Couldn’t connect: {{error}}', { error: answer.error })
                  );
                } catch (err) {
                  setOk(false);
                  setResult((err as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              {i18n.t('Test connection')}
            </Button>
            <Button variant="ghost" disabled={busy} onClick={close}>
              {i18n.t('Cancel')}
            </Button>
            <Button variant="primary" type="submit" disabled={busy}>
              {i18n.t('Save')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}
export function PrinterSettings() {
  const [printers, setPrinters] = useState<Config[]>([]),
    [types, setTypes] = useState<PrinterType[]>([]),
    [machines, setMachines] = useState<Machine[] | null>(null),
    [live, setLive] = useState(() => window.PrinterDashboard?.list() || []),
    [dialog, setDialog] = useState<Config | null | false>(false),
    [error, setError] = useState(''),
    [notice, setNotice] = useState('');
  const refresh = async () => {
    try {
      const [list, types] = await Promise.all([
        api<Config[]>('/api/printer-setup'),
        api<PrinterType[]>('/api/printer-setup/types'),
      ]);
      setPrinters(list);
      setTypes(types);
      setError('');
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const canManage = may('printers:manage');
  useEffect(() => {
    if (!canManage) return;
    void refresh();
    api<Machine[]>('/api/printer-setup/machines')
      .then(setMachines)
      .catch(() => setMachines(null));
    const update = (event: Event) => {
      setLive((event as CustomEvent<typeof live>).detail);
    };
    window.addEventListener('hub:printers', update);
    return () => window.removeEventListener('hub:printers', update);
  }, []);
  useEffect(() => {
    const openFromRoute = () => {
      if (location.hash === '#settings/add' && types.length) {
        setDialog(null);
        history.replaceState(null, '', '#settings');
      }
    };
    openFromRoute();
    window.addEventListener('hashchange', openFromRoute);
    return () => window.removeEventListener('hashchange', openFromRoute);
  }, [types]);
  return (
    <>
      {may('settings:manage') && <CurrencySettings />}
      {may('settings:manage') && <EnergyTariffSettings />}
      {canManage && (
        <section className="panel">
          <div className="panel-head">
            <h3>{i18n.t('Printers')}</h3>
            <Button
              variant="primary"
              disabled={!types.length || !allPrinters(currentUser())}
              onClick={() => setDialog(null)}
            >
              {i18n.t('Add printer')}
            </Button>
          </div>
          <p className="dlg-hint">
            {i18n.t(
              'Klipper (Moonraker), OctoPrint, Prusa (PrusaLink), FlashForge Adventurer 5M and Anycubic Kobra X printers connect over your network. Job history stays when you remove a printer.'
            )}
          </p>
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          {notice && <p role="status">{notice}</p>}
          <ul className="ps-list">
            {printers.map((printer) => {
              const state = live.find((entry) => entry.id === printer.id),
                status = state?.online ? state.status : 'offline';
              return (
                <li key={printer.id}>
                  <div className="ps-info">
                    <strong>{printer.name}</strong>
                    <span className="ps-where">
                      {[types.find((entry) => entry.type === printer.type)?.label || printer.type, printer.host]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                    {state?.error && !state.online && <span className="ps-error">{state.error}</span>}
                  </div>
                  <span className="pill" data-s={status}>
                    {i18n.t(labels[status] || status)}
                  </span>
                  <Button size="small" onClick={() => setDialog(printer)}>
                    {i18n.t('Edit')}
                  </Button>
                </li>
              );
            })}
          </ul>
          {!printers.length && !error && (
            <p className="ps-empty">
              {i18n.t('No printers yet.')} <strong>{i18n.t('Add printer')}</strong>{' '}
              {i18n.t('to connect your first one.')}
            </p>
          )}
        </section>
      )}
      {dialog !== false && (
        <PrinterDialog
          printer={dialog}
          types={types}
          machines={machines}
          close={() => setDialog(false)}
          saved={(message) => {
            setNotice(message);
            void refresh();
          }}
        />
      )}
    </>
  );
}

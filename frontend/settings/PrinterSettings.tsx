import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import { SettingsTabs } from '../components/SettingsTabs';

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
      every.startsWith('seconds:') ? `Every ${every.split(':')[1]} seconds` : `Every ${every.split(':')[1]} layers`,
    ]);
  const length = String(printer?.timelapseLength || 0);
  if (!lengthOptions.some(([value]) => value === length)) lengthOptions.push([length, `${length} seconds`]);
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
      closeOnBackdrop
    >
      <Modal.Body className="form printer-settings-content">
        <Modal.Header className="printer-settings-header">
          <h3 id="printer-settings-title">{printer ? `Edit ${printer.name}` : 'Add a printer'}</h3>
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
              saved(`${printer ? 'Saved' : 'Added'} ${body.name}`);
              close();
            } catch (err) {
              setOk(false);
              setResult((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <label>
            Type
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
                  {entry.label}
                </option>
              ))}
            </select>
          </label>
          <p className="dlg-hint">{selectedType?.help}</p>
          <label>
            Name
            <input
              name="name"
              maxLength={40}
              required
              placeholder="e.g. Voron 2.4"
              defaultValue={printer?.name || ''}
              autoFocus
            />
          </label>
          <div className="form" key={type}>
            {selectedType?.fields.map((field) =>
              field.type === 'checkbox' ? (
                <label key={field.key} className="check">
                  <input type="checkbox" name={field.key} defaultChecked={!!printer?.[field.key]} />
                  {field.label}
                </label>
              ) : (
                <div className="ps-field" key={field.key}>
                  <label>
                    {field.label}
                    {field.required ? '' : ' (optional)'}
                    <input
                      name={field.key}
                      type={field.type === 'password' ? 'password' : 'text'}
                      defaultValue={field.type === 'password' ? '' : String(printer?.[field.key] ?? '')}
                      placeholder={
                        field.type === 'password' && printer?.[`${field.key}Set`]
                          ? 'Saved — leave empty to keep it'
                          : field.placeholder || ''
                      }
                      autoComplete={field.type === 'password' ? 'new-password' : 'off'}
                      spellCheck={false}
                      required={!!field.required && !(field.type === 'password' && printer?.[`${field.key}Set`])}
                    />
                  </label>
                  {field.help && <p className="dlg-hint">{field.help}</p>}
                </div>
              )
            )}
          </div>
          <label className="check">
            <input type="checkbox" checked={timelapse} onChange={(event) => setTimelapse(event.target.checked)} />{' '}
            Record a timelapse of every print (printers with a camera)
          </label>
          <div className="form" hidden={!timelapse}>
            <div className="form-row">
              <label>
                Take a frame
                <select name="every" defaultValue={every}>
                  {frameOptions.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Video length
                <select name="length" defaultValue={length}>
                  {lengthOptions.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <p className="dlg-hint">
              Automatic is 10 seconds plus 5 per hour printed. A video can only be as long as its frames allow. Changes
              also apply to a print already running, but not to finished videos.
            </p>
          </div>
          <fieldset className="ps-slicer">
            <legend>Slice with</legend>
            <div className="form-row">
              <label>
                Brand
                <select value={vendor} disabled={!machines} onChange={(event) => changeVendor(event.target.value)}>
                  <option value="">Don’t slice for this printer</option>
                  {machines?.map((entry) => (
                    <option key={entry.vendor} value={entry.vendor}>
                      {entry.vendor}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                OrcaSlicer printer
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
                ? 'The OrcaSlicer profile used when you slice models for this printer. Pick the closest match.'
                : 'The slicer isn’t running, so the profile can’t be picked now. You can set it later.'}
            </p>
          </fieldset>
          <details className="ps-advanced" open={advanced} onToggle={(event) => setAdvanced(event.currentTarget.open)}>
            <summary>Advanced</summary>
            <label>
              Sliced-file check
              <input
                name="modelMatch"
                placeholder="e.g. voron|v2.4"
                spellCheck={false}
                defaultValue={printer?.modelMatch || ''}
              />
            </label>
            <p className="dlg-hint">
              A pattern matched against the printer name in a G-code file’s header. Files that don’t match are refused.
              Leave empty to skip the check.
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
                  if (!confirm(`Remove ${printer.name}? Its job history and filament rolls stay in the log.`)) return;
                  setBusy(true);
                  try {
                    await api(`/api/printer-setup/${encodeURIComponent(printer.id)}`, 'DELETE');
                    saved(`Removed ${printer.name}`);
                    close();
                  } catch (err) {
                    setOk(false);
                    setResult((err as Error).message);
                    setBusy(false);
                  }
                }}
              >
                Remove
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
                setResult('Connecting… (up to 10 seconds)');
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
                      : `Couldn’t connect: ${answer.error}`
                  );
                } catch (err) {
                  setOk(false);
                  setResult((err as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Test connection
            </Button>
            <Button variant="ghost" disabled={busy} onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" type="submit" disabled={busy}>
              Save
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
  useEffect(() => {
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
      <h2 className="page-h">Settings</h2>
      <SettingsTabs current="settings" />
      <section className="panel">
        <div className="panel-head">
          <h3>Printers</h3>
          <Button variant="primary" disabled={!types.length} onClick={() => setDialog(null)}>
            Add printer
          </Button>
        </div>
        <p className="dlg-hint">
          Klipper (Moonraker), OctoPrint, Prusa (PrusaLink), FlashForge Adventurer 5M and Anycubic Kobra X printers
          connect over your network. Job history stays when you remove a printer.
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
                  {labels[status] || status}
                </span>
                <Button size="small" onClick={() => setDialog(printer)}>
                  Edit
                </Button>
              </li>
            );
          })}
        </ul>
        {!printers.length && !error && (
          <p className="ps-empty">
            No printers yet. <strong>Add printer</strong> to connect your first one.
          </p>
        )}
      </section>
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

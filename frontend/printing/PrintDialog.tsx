import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';

interface Color {
  index: number;
  color: number[];
  material: string;
  grams?: number;
  slot: number | null;
}
interface Slot {
  index: number;
  color: number[];
  type: string;
  ready: boolean;
}
interface Options {
  colors: Color[];
  slots: Slot[];
  options: { key: string; label: string; default: boolean }[];
}
interface Request {
  printerId: string;
  printerName: string;
  file: string;
  libraryItem: { id: string; name: string } | null;
}
const rgb = (color?: number[]) => (color ? `rgb(${color.slice(0, 3).join(',')})` : 'transparent');

export function SlotRow({
  color,
  slots,
  selected,
  change,
}: {
  color: Color;
  slots: Slot[];
  selected: string;
  change: (value: string) => void;
}) {
  const slot = slots.find((item) => String(item.index) === selected);
  const far = slot && color.color.reduce((sum, value, i) => sum + (value - (slot.color[i] ?? 0)) ** 2, 0) > 120 ** 2;
  const base = (value: string) =>
    String(value || '')
      .split(/\s+/)[0]
      .toUpperCase();
  const problems = slot
    ? [
        !slot.ready && i18n.t('this slot is empty'),
        color.material &&
          slot.type &&
          !base(slot.type).includes(base(color.material)) &&
          !base(color.material).includes(base(slot.type)) &&
          i18n.t('this slot has {{actual}}, the file wants {{expected}}', {
            actual: slot.type,
            expected: color.material,
          }),
        far && i18n.t('this slot looks like a different color'),
      ].filter(Boolean)
    : [];
  return (
    <>
      <div className="map-row">
        <span className="swatch" style={{ background: rgb(color.color) }} />
        <span className="map-label">
          {i18n.t('Color')} {color.index + 1} · {color.material}
          {color.grams ? ` · ${color.grams.toFixed(1)} g` : ''}
        </span>
        <span className="map-arrow">→</span>
        <span className="swatch slot-swatch" style={{ background: rgb(slot?.color) }} />
        <select
          aria-label={i18n.t('Slot for color {{number}}', { number: color.index + 1 })}
          className={slot && !slot.ready ? 'warn' : ''}
          value={selected}
          onChange={(event) => change(event.target.value)}
        >
          <option value="" disabled>
            {i18n.t('Pick a slot')}
          </option>
          {slots.map((item) => (
            <option key={item.index} value={item.index}>
              {i18n.t('Slot')} {item.index + 1} · {item.type}
              {item.ready ? '' : i18n.t(' (not loaded)')}
            </option>
          ))}
        </select>
      </div>
      {problems.length > 0 && (
        <p className="map-note">
          {i18n.t('Color')} {color.index + 1}: {problems.join('; ')}.
        </p>
      )}
    </>
  );
}

function Dialog({ request, close }: { request: Request; close: () => void }) {
  const [options, setOptions] = useState<Options | null>(null),
    [mapping, setMapping] = useState<Record<number, string>>({}),
    [checks, setChecks] = useState<Record<string, boolean>>({});
  const [confirmed, setConfirmed] = useState(false),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false),
    [revision, setRevision] = useState(0);
  const [fileName, setFileName] = useState(request.file);
  useEffect(() => {
    let active = true;
    setOptions(null);
    setError('');
    api<Options>(
      `/api/printers/${encodeURIComponent(request.printerId)}/print-options?file=${encodeURIComponent(fileName)}`
    )
      .then((value) => {
        if (!active) return;
        setOptions(value);
        setMapping(
          Object.fromEntries(value.colors.map((color) => [color.index, color.slot == null ? '' : String(color.slot)]))
        );
        setChecks(Object.fromEntries(value.options.map((option) => [option.key, !!option.default])));
        setConfirmed(false);
      })
      .catch((e: Error) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [request, revision, fileName]);
  const ready =
    options &&
    options.colors.every((color) => mapping[color.index] !== '' && mapping[color.index] !== undefined) &&
    (options.colors.length <= 1 || confirmed);
  return (
    <Modal titleId="print-confirm-title" onClose={close} busy={busy}>
      <Modal.Body>
        <h3 id="print-confirm-title">
          {i18n.t('Print on')} {request.printerName}
        </h3>
        <p className="pd-file">{fileName}</p>
        <div className="pd-body">
          {!options && !error && <p className="dlg-hint">{i18n.t('Loading print options…')}</p>}
          {error && (
            <>
              <p className="err" role="alert">
                {error}
              </p>
              {request.libraryItem && (
                <Button
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      await api(`/api/library/${encodeURIComponent(request.libraryItem!.id)}/send`, 'POST', {
                        printerId: request.printerId,
                      });
                      setFileName(request.libraryItem!.name);
                      setRevision((n) => n + 1);
                    } catch (e) {
                      setError((e as Error).message);
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  {i18n.t('Send from library first')}
                </Button>
              )}
            </>
          )}
          {options && (
            <>
              {options.colors.length > 0 && (
                <>
                  <p className="pd-section">
                    {options.colors.length > 1
                      ? i18n.t('Check these {{count}} colors', { count: options.colors.length })
                      : i18n.t('Filament for each color')}
                  </p>
                  {options.colors.length > 1 && (
                    <p className="dlg-hint">
                      {i18n.t('Each color prints from the slot beside it. Check they match what is loaded.')}
                    </p>
                  )}
                  {options.colors.map((color) => (
                    <SlotRow
                      key={color.index}
                      color={color}
                      slots={options.slots}
                      selected={mapping[color.index] ?? ''}
                      change={(value) => {
                        setMapping({ ...mapping, [color.index]: value });
                        setConfirmed(false);
                      }}
                    />
                  ))}
                </>
              )}
              {options.colors.length > 1 && (
                <label className="check pd-colors-ok">
                  <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />{' '}
                  {i18n.t('I checked the colors and slots')}
                </label>
              )}
              {options.options.map((option) => (
                <label className="check" key={option.key}>
                  <input
                    type="checkbox"
                    checked={!!checks[option.key]}
                    onChange={(event) => setChecks({ ...checks, [option.key]: event.target.checked })}
                  />{' '}
                  {i18n.t(option.label)}
                </label>
              ))}
              <p className="dlg-hint">{i18n.t('Make sure the bed is clear before starting.')}</p>
            </>
          )}
        </div>
        <Modal.Actions>
          <Button variant="ghost" disabled={busy} onClick={close}>
            {i18n.t('Cancel')}
          </Button>
          <Button
            variant="primary"
            disabled={!ready || busy}
            onClick={async () => {
              setBusy(true);
              try {
                await api(`/api/printers/${encodeURIComponent(request.printerId)}/print`, 'POST', {
                  file: fileName,
                  mapping: Object.fromEntries(Object.entries(mapping).map(([key, value]) => [key, Number(value)])),
                  ...checks,
                });
                close();
              } catch (e) {
                setError((e as Error).message);
              } finally {
                setBusy(false);
              }
            }}
          >
            {i18n.t('Start print')}
          </Button>
        </Modal.Actions>
      </Modal.Body>
    </Modal>
  );
}

export function PrintDialogHost() {
  const [request, setRequest] = useState<Request | null>(null),
    [key, setKey] = useState(0);
  useEffect(() => {
    const open = (event: Event) => {
      setRequest((event as CustomEvent<Request>).detail);
      setKey((value) => value + 1);
    };
    window.addEventListener('hub:open-print', open);
    return () => window.removeEventListener('hub:open-print', open);
  }, []);
  return request ? <Dialog key={key} request={request} close={() => setRequest(null)} /> : null;
}

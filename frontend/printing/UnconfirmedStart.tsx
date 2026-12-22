import i18n from '../i18n';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';

interface Start {
  id: string;
  fileName: string;
  by: string | null;
  at: number;
}

// A start the printer never answered. Nobody can start another print there until
// it shows up on the printer or someone goes and looks.
export function UnconfirmedStart({
  printerId,
  check,
  changed,
  settled,
}: {
  printerId: string;
  check: number;
  changed: (unconfirmed: boolean) => void;
  settled: (started: boolean) => void;
}) {
  const [start, setStart] = useState<Start | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const url = `/api/printers/${encodeURIComponent(printerId)}/dispatch`;
  useEffect(() => {
    let active = true;
    api<Start | null>(url)
      .then((value) => {
        if (!active) return;
        setStart(value);
        changed(!!value);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      });
    return () => {
      active = false;
    };
  }, [url, check, changed]);
  const settle = async (started: boolean) => {
    if (!start) return;
    setBusy(true);
    setError('');
    try {
      await api(url, 'POST', { id: start.id, started });
      setStart(null);
      changed(false);
      settled(started);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  if (!start && !error) return null;
  return (
    <div className="map-note start-unconfirmed" role="alert">
      {start && (
        <>
          <p>
            <strong>{i18n.t('The last start wasn’t confirmed')}</strong>
          </p>
          <p>
            {i18n.t('{{file}}, sent by {{name}} on {{date}}. Look at the printer: is it printing this file?', {
              file: start.fileName,
              name: start.by || i18n.t('Former member'),
              date: new Date(start.at).toLocaleString(),
            })}
          </p>
          <div className="start-unconfirmed-actions">
            <Button size="small" disabled={busy} onClick={() => void settle(true)}>
              {i18n.t('Yes, it started')}
            </Button>
            <Button size="small" disabled={busy} onClick={() => void settle(false)}>
              {i18n.t('No, it didn’t start')}
            </Button>
          </div>
        </>
      )}
      {error && <p className="err">{error}</p>}
    </div>
  );
}

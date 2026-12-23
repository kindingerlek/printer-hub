import { useEffect, useState } from 'react';
import i18n from '../i18n';
import { formatNumber } from '../number';
import { api } from '../api';
import { Button } from '../components/Button';
import type { Job } from './model';

type Telemetry = {
  source: string | null;
  unit: string;
  verified: boolean;
  latest: { totalMm: number; observedAt: number } | null;
  candidates: { slot: number; lengthMm: number; estimatedGrams: number | null }[];
  unassignedMm: number;
  interruptions: number;
};
type Debit = {
  spoolId: number;
  grams: number;
  status: 'prepared' | 'sending' | 'uncertain' | 'applied';
  reason: string;
};
type Slot = { slot: number; spoolmanId: number | null; material: string | null };
export function SpoolReconciliation({
  job,
  slots,
  suggested,
  suggestedReason = '',
}: {
  job: Job;
  slots: Slot[];
  suggested?: Record<number, number>;
  suggestedReason?: string;
}) {
  const [telemetry, setTelemetry] = useState<Telemetry | null>(null),
    [debits, setDebits] = useState<Debit[]>([]);
  const [spool, setSpool] = useState(''),
    [grams, setGrams] = useState(''),
    [reason, setReason] = useState('');
  const [ack, setAck] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [resolution, setResolution] = useState<Record<number, string>>({}),
    [evidence, setEvidence] = useState<Record<number, string>>({});
  const base = `/api/jobs/${encodeURIComponent(job.id)}`;
  const reload = async () => {
    const [t, d] = await Promise.all([
      api<Telemetry>(`${base}/filament-telemetry`),
      api<Debit[]>(`${base}/spool-debits`),
    ]);
    setTelemetry(t);
    setDebits(d);
  };
  useEffect(() => {
    let active = true;
    const update = () =>
      Promise.all([api<Telemetry>(`${base}/filament-telemetry`), api<Debit[]>(`${base}/spool-debits`)])
        .then(([t, d]) => {
          if (active) {
            setTelemetry(t);
            setDebits(d);
          }
        })
        .catch((err: Error) => {
          if (active) setError(err.message);
        });
    void update();
    const timer = job.outcome === 'printing' ? setInterval(update, 5000) : null;
    return () => {
      active = false;
      if (timer) clearInterval(timer);
    };
  }, [base, job.outcome]);
  const act = async (path: string, body: object) => {
    setBusy(true);
    setError('');
    try {
      await api(path, 'POST', body);
      await reload();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const eligible = [
    ...new Map(slots.filter((slot) => slot.spoolmanId).map((slot) => [slot.spoolmanId, slot])).values(),
  ];
  return (
    <section className="filament-reconcile">
      <h4>{i18n.t('Printer telemetry')}</h4>
      {telemetry?.latest ? (
        <>
          <p>
            {i18n.t(telemetry.source === 'mock.supplies_usage' ? 'Simulated telemetry' : 'Reported total')}:{' '}
            {telemetry.latest.totalMm.toFixed(1)} mm ·{' '}
            {new Date(telemetry.latest.observedAt).toLocaleTimeString(i18n.language)}
          </p>
          {telemetry.candidates.map((item) => (
            <p key={item.slot}>
              {i18n.t('Slot')} {item.slot + 1}: {item.lengthMm.toFixed(1)} mm
              {item.estimatedGrams != null ? ` · ~${item.estimatedGrams.toFixed(2)} g` : ''} · {i18n.t('unverified')}
            </p>
          ))}
          <p>
            {i18n.t('Unassigned intervals')}: {telemetry.unassignedMm.toFixed(1)} mm ·{' '}
            {i18n.t('{{count}} interruptions', { count: telemetry.interruptions })}
          </p>
          <p className="dlg-hint">
            {i18n.t(
              'Telemetry units and slot attribution need verification on this printer. Do not treat these values as measured grams.'
            )}
          </p>
        </>
      ) : (
        <p className="dlg-hint">{i18n.t('No filament telemetry has been observed for this print.')}</p>
      )}
      <h4>{i18n.t('Spoolman consumption')}</h4>
      {debits.map((item) => (
        <div className="filament-debit" key={item.spoolId}>
          <strong>
            Spoolman #{item.spoolId} · {formatNumber(item.grams)} g · {i18n.t(`Debit status ${item.status}`)}
          </strong>
          {item.status === 'prepared' && (
            <Button disabled={busy} onClick={() => void act(`${base}/spool-debits/${item.spoolId}/send`, {})}>
              {i18n.t('Send confirmed debit')}
            </Button>
          )}
          {item.status === 'uncertain' && (
            <>
              <p>
                {i18n.t(
                  'The result is uncertain. Inspect the spool in Spoolman before deciding; do not send it again until reviewed.'
                )}
              </p>
              <label>
                {i18n.t('What happened?')}
                <select
                  value={resolution[item.spoolId] || ''}
                  onChange={(event) => setResolution({ ...resolution, [item.spoolId]: event.target.value })}
                >
                  <option value="">{i18n.t('Select an option')}</option>
                  <option value="applied">{i18n.t('Debit was applied')}</option>
                  <option value="not_applied">{i18n.t('Debit was not applied')}</option>
                </select>
              </label>
              <label>
                {i18n.t('Evidence')}
                <input
                  value={evidence[item.spoolId] || ''}
                  onChange={(event) => setEvidence({ ...evidence, [item.spoolId]: event.target.value })}
                />
              </label>
              <Button
                disabled={busy || !resolution[item.spoolId] || (evidence[item.spoolId] || '').trim().length < 3}
                onClick={() =>
                  void act(`${base}/spool-debits/${item.spoolId}/resolve`, {
                    resolution: resolution[item.spoolId],
                    reason: evidence[item.spoolId],
                  })
                }
              >
                {i18n.t('Record review')}
              </Button>
            </>
          )}
        </div>
      ))}
      {['completed', 'failed', 'cancelled'].includes(job.outcome) && eligible.length > 0 && (
        <form
          className="form"
          onSubmit={async (event) => {
            event.preventDefault();
            await act(`${base}/spool-debits`, {
              spoolId: Number(spool),
              grams: Number(grams),
              reason,
              soleWriter: ack,
              confirmed: ack,
            });
          }}
        >
          <label>
            {i18n.t('Roll')}
            <select
              value={spool}
              onChange={(event) => {
                const grams = suggested?.[Number(event.target.value)];
                setSpool(event.target.value);
                setGrams(grams ? String(grams) : '');
                setReason(grams ? suggestedReason : '');
                setAck(false);
              }}
              required
            >
              <option value="">{i18n.t('Select an option')}</option>
              {eligible
                .filter((slot) => !debits.some((entry) => entry.spoolId === slot.spoolmanId))
                .map((slot) => (
                  <option key={slot.spoolmanId} value={slot.spoolmanId!}>
                    Spoolman #{slot.spoolmanId} · {i18n.t('Slot')} {slot.slot + 1} · {slot.material}
                  </option>
                ))}
            </select>
          </label>
          <label>
            {i18n.t('Reviewed consumption (g)')}
            <input
              type="number"
              step="any"
              min="0.001"
              max="100000"
              value={grams}
              onChange={(event) => setGrams(event.target.value)}
              required
            />
          </label>
          <label>
            {i18n.t('Weight source and reason')}
            <input
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              minLength={3}
              maxLength={500}
              required
            />
          </label>
          <label className="check">
            <input type="checkbox" checked={ack} onChange={(event) => setAck(event.target.checked)} />
            {i18n.t('I reviewed the weight and confirm no other integration records this consumption.')}
          </label>
          <Button type="submit" disabled={busy || !ack || !spool}>
            {i18n.t('Prepare debit')}
          </Button>
        </form>
      )}
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

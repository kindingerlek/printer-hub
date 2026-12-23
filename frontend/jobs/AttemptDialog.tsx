import { useEffect, useState } from 'react';
import { api } from '../api';
import i18n from '../i18n';
import { formatNumber } from '../number';
import { may } from '../permissions';
import { ClosingPanel } from './ClosingPanel';
import { Button } from '../components/Button';
import { rollName } from './rollName';
import { Modal } from '../components/Modal';

interface Detail {
  revision: number;
  certainty: string;
  outcome: string;
  owner: string | null;
  request?: { title: string; version: number };
  rolls: { roll: string; grams: number | null; source: string; reason?: string }[];
  issues: string[];
  unassigned: { slot: number | null; grams: number | null }[];
  options?: { roll: string }[];
  candidates?: { requestId: string; version: number }[];
  people?: { id: string; username: string }[];
  requests?: { id: string; version: number; title: string }[];
  may: { link: boolean; requests: boolean; reconcile: boolean };
  reconciled: boolean;
}
export function AttemptDialog({ id, close }: { id: string; close: () => void }) {
  const path = '/api/jobs/' + encodeURIComponent(id) + '/attempt';
  const [data, setData] = useState<Detail | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    api<Detail>(path)
      .then((d) => active && setData(d))
      .catch((e) => active && setError(e.message));
    return () => {
      active = false;
    };
  }, [path]);
  async function save(action: string, body: object) {
    setBusy(true);
    setError('');
    try {
      setData(await api<Detail>(path + '/' + action, 'POST', { ...body, revision: data?.revision }));
    } catch (e) {
      setError(String(e));
    } finally {
      setBusy(false);
    }
  }
  const t = (s: string) => i18n.t(s);
  const choices = [
    { to: 'external', label: t('External print') },
    ...(data?.people || []).map((p) => ({ to: 'user', user: p.id, label: p.username })),
    ...(data?.requests || []).map((r) => ({
      to: 'request',
      request: r.id,
      version: r.version,
      label:
        r.title +
        ' · v' +
        r.version +
        (data?.candidates?.some((c) => c.requestId === r.id && c.version === r.version)
          ? ' · ' + t('Possible match')
          : ''),
    })),
  ];
  const rolls = [
    ...new Set([...(data?.options || []).map((r) => r.roll), ...(data?.rolls || []).map((r) => r.roll), 'unknown']),
  ];
  return (
    <Modal titleId="attempt-title" onClose={close} closeOnBackdrop full className="wide attempt-dialog">
      <Modal.Body className="form">
        <Modal.Header className="finance-dialog-head">
          <h2 id="attempt-title">{t('Print attempt')}</h2>
          <Button size="small" onClick={close}>
            {t('Close')}
          </Button>
        </Modal.Header>
        {error && <p role="alert">{error}</p>}
        {!data && !error && t('Loading…')}
        {data && (
          <div key={data.revision} className="form">
            <p>
              {t(data.certainty)} · {t(data.outcome)} · {data.owner || t('Unassigned')}
              {data.request && ' · ' + data.request.title + ' · v' + data.request.version}
            </p>
            {data.may.link && (
              <form
                className="form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void save('link', { ...choices[Number(f.get('target'))], reason: f.get('reason') });
                }}
              >
                <label>
                  {t('Assign print to')}
                  <select required name="target" defaultValue="">
                    <option value="" disabled>
                      {t('Choose')}
                    </option>
                    {choices.map((c, i) => (
                      <option key={i} value={i}>
                        {c.label}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {t('Reason')}
                  <input required minLength={3} maxLength={500} name="reason" />
                </label>
                <Button type="submit" disabled={busy}>
                  {t('Confirm assignment')}
                </Button>
              </form>
            )}
            <h3>{t(data.reconciled ? 'Reconciled usage' : 'Estimated usage')}</h3>
            {data.rolls.map((r) => (
              <p key={r.roll}>
                {rollName(r.roll)} · {formatNumber(r.grams)} g · {t(r.source)}
                {r.reason && ` · ${r.reason}`}
              </p>
            ))}
            {data.unassigned.map((r, i) => (
              <p key={i}>
                {t('Unassigned')} · {formatNumber(r.grams)} g
              </p>
            ))}
            {data.issues.map((s) => (
              <p key={s}>{t(s)}</p>
            ))}
            {data.may.reconcile && (
              <form
                className="form"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void save('reconcile', {
                    rolls: rolls.filter((r) => f.get(r) !== '').map((r) => ({ roll: r, grams: Number(f.get(r)) })),
                    reason: f.get('reason'),
                  });
                }}
              >
                {rolls.map((r) => (
                  <label key={r}>
                    {rollName(r)} (g)
                    <input
                      name={r}
                      type="number"
                      min="0"
                      max="100000"
                      step="0.001"
                      defaultValue={data.rolls.find((v) => v.roll === r)?.grams ?? ''}
                    />
                  </label>
                ))}
                <label>
                  {t('Reason')}
                  <input name="reason" maxLength={500} />
                </label>
                <Button type="submit" disabled={busy}>
                  {t('Reconcile usage')}
                </Button>
              </form>
            )}
          </div>
        )}
        {data && data.outcome !== 'printing' && may('costs:assets') && (
          <ClosingPanel
            id={id}
            revision={data.revision}
            closed={() => void api<Detail>(path).then(setData, (e: Error) => setError(e.message))}
          />
        )}
      </Modal.Body>
    </Modal>
  );
}

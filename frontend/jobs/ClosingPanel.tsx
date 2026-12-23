import { useEffect, useState } from 'react';
import { api } from '../api';
import i18n from '../i18n';
import { formatNumber } from '../number';
import { Button } from '../components/Button';
import { rollName } from './rollName';
import { brlCents, parseDecimal } from '../requests/costText';

export interface Closing {
  closed: {
    charged: boolean;
    consumerName: string | null;
    creditorName: string | null;
    otherCents: number;
    reason: string;
    closedBy: string | null;
    closedAt: number;
  } | null;
  blocks: string[];
  revision?: number;
  consumerName?: string | null;
  rolls?: {
    roll: string;
    material: string | null;
    spoolmanId: number | null;
    grams: number;
    shared: boolean;
    stock: string;
  }[];
  cost?: { forecastCents: number | null; lines: { kind: string; kwh?: string; cents: number | null }[] };
  otherCents?: number | null;
  decide?: boolean;
  people: { id: string; username: string }[];
}
const blockText: Record<string, string> = {
  owner: 'First confirm who this print was for.',
  usage: 'First reconcile the filament of this print.',
  assigned: 'The filament of this print was already charged under Spools, so there is nothing left to close here.',
  uncertain: 'A Spoolman debit has an unknown result. Resolve it first.',
  differs: 'The weight taken from Spoolman isn’t the reconciled one. Reconcile the usage again.',
  missing: 'A shared roll has no confirmed debit in Spoolman yet.',
};
const stockText: Record<string, string> = {
  confirmed: 'Stock confirmed',
  uncertain: 'Debit with unknown result',
  differs: 'Different weight in stock',
  missing: 'Not taken from stock',
  none: 'Not in Spoolman',
};

export function ClosingView({
  data,
  busy = false,
  save,
}: {
  data: Closing;
  busy?: boolean;
  save: (body: object) => void;
}) {
  const [charge, setCharge] = useState(true),
    [amount, setAmount] = useState(data.otherCents == null ? '' : (data.otherCents / 100).toFixed(2).replace('.', ',')),
    [bad, setBad] = useState(false);
  const { closed } = data;
  if (closed)
    return (
      <p>
        {i18n.t(closed.charged ? 'Closed and charged to {{name}}' : 'Closed without charging {{name}}', {
          name: closed.consumerName,
        })}
        {closed.otherCents > 0 &&
          ` · ${i18n.t('{{amount}} owed to {{name}}', { amount: brlCents(closed.otherCents), name: closed.creditorName })}`}
        {' · '}
        {closed.closedBy}, {new Date(closed.closedAt).toLocaleString()}
        {closed.reason && ` · ${closed.reason}`}
      </p>
    );
  const parsed = parseDecimal(amount),
    cents = parsed == null ? null : Math.round(Number(parsed) * 100),
    explain = !charge || !!data.decide || cents !== data.otherCents;
  const energy = data.cost?.lines.find((line) => line.kind === 'energy');
  return (
    <>
      <ul className="cost-lines">
        {data.rolls?.map((roll) => (
          <li key={roll.roll}>
            <span>
              <strong>
                {[roll.material, roll.spoolmanId && `#${roll.spoolmanId}`].filter(Boolean).join(' ') ||
                  rollName(roll.roll)}
              </strong>
              <small>
                {i18n.t(stockText[roll.stock])}
                {roll.shared && ` · ${i18n.t('Shared roll, charged at what its owners paid')}`}
              </small>
            </span>
            <span>{formatNumber(roll.grams)} g</span>
          </li>
        ))}
        {energy && (
          <li>
            <span>
              <strong>{i18n.t('Energy')}</strong>
              <small>{energy.kwh} kWh</small>
            </span>
            <span>{energy.cents == null ? i18n.t('Pending') : brlCents(energy.cents)}</span>
          </li>
        )}
        {data.cost?.forecastCents != null && (
          <li>
            <span>{i18n.t('Approved forecast')}</span>
            <span>{brlCents(data.cost.forecastCents)}</span>
          </li>
        )}
      </ul>
      {data.blocks.map((block) => (
        <p key={block}>{i18n.t(blockText[block])}</p>
      ))}
      {!data.blocks.length && (
        <form
          className="form"
          onSubmit={(event) => {
            event.preventDefault();
            if (charge && cents == null) return setBad(true);
            setBad(false);
            const form = new FormData(event.currentTarget);
            save({
              charge,
              revision: data.revision,
              reason: form.get('reason') || '',
              ...(charge ? { otherCents: cents, creditor: cents ? form.get('creditor') : null } : {}),
            });
          }}
        >
          <label>
            {i18n.t('Closing')}
            <select
              value={charge ? 'charge' : 'waive'}
              onChange={(event) => setCharge(event.target.value === 'charge')}
            >
              <option value="charge">{i18n.t('Charge {{name}}', { name: data.consumerName })}</option>
              <option value="waive">{i18n.t('Close without charging')}</option>
            </select>
          </label>
          {charge && (
            <label>
              {i18n.t('Energy and other material (BRL)')}
              <input inputMode="decimal" required value={amount} onChange={(event) => setAmount(event.target.value)} />
              <small>{i18n.t('Shared rolls are charged separately. Enter 0 if nothing else is owed.')}</small>
            </label>
          )}
          {bad && (
            <p className="err" role="alert">
              {i18n.t('Enter a valid amount in BRL')}
            </p>
          )}
          {charge && !!cents && (
            <label>
              {i18n.t('Who paid for it')}
              <select name="creditor" required defaultValue="">
                <option value="" disabled>
                  {i18n.t('Choose')}
                </option>
                {data.people.map((person) => (
                  <option key={person.id} value={person.id}>
                    {person.username}
                  </option>
                ))}
              </select>
            </label>
          )}
          {explain && (
            <label>
              {i18n.t('Reason')}
              <input name="reason" required minLength={3} maxLength={500} />
            </label>
          )}
          <Button variant="primary" type="submit" disabled={busy}>
            {i18n.t('Close this print')}
          </Button>
          <small>{i18n.t('This can’t be undone here. Correct a charge with a reversal in the statement.')}</small>
        </form>
      )}
    </>
  );
}

// The cost of a finished print, for those who assign usage. `revision` changes
// whenever the attempt does.
export function ClosingPanel({ id, revision, closed }: { id: string; revision: number; closed: () => void }) {
  const [data, setData] = useState<Closing | null>(null),
    [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const url = '/api/closings/' + encodeURIComponent(id);
  useEffect(() => {
    let active = true;
    setData(null);
    api<Closing>(url)
      .then((value) => active && setData(value))
      .catch((err: Error) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [url, revision]);
  async function save(body: object) {
    setBusy(true);
    setError('');
    try {
      setData(await api<Closing>(url, 'POST', body));
      closed();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section>
      <h3>{i18n.t('Cost closing')}</h3>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
      {data ? (
        <ClosingView key={data.revision} data={data} busy={busy} save={(body) => void save(body)} />
      ) : (
        !error && <p>{i18n.t('Loading…')}</p>
      )}
    </section>
  );
}

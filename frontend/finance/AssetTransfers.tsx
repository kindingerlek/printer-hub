import { PersonSelect } from '../components/PersonSelect';
import { Person } from '../components/Avatar';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import i18n from '../i18n';
import { Panel } from '../components/Panel';
import type { User } from '../types';
import { money } from './types';

type Party = { id: string; username: string; weight?: string; mg?: number; percent?: number };
type Asset = { kind: 'printer' | 'spool'; asset: string; label: string; revision: number; owners: Party[] };
type Mode = 'paid' | 'pending' | 'installments' | 'gift' | 'transfer';
export type Movement = Omit<Asset, 'owners'> & {
  id: string;
  effective: string;
  created: number;
  mode: Mode;
  actor?: string;
  seller?: string;
  buyer?: string;
  actorName: string;
  sellerName: string;
  buyerName: string;
  quantity: number;
  cents: number;
  snapshot: Party[];
  installments: { number: number; due: string; cents: number; paidAt: number | null; entry: string | null }[];
};
type Report = {
  today: string;
  events: Movement[];
  history: { printer: string; revision: number; actor?: string; actorName: string; created: number; owners: Party[] }[];
};
type Props = { admin: boolean; canPay: boolean; users: User[]; revision: number; reload: () => void };
const modeNames: Record<Mode, string> = {
  pending: 'Sale · unpaid',
  paid: 'Sale · paid in full',
  installments: 'Sale · monthly installments',
  gift: 'Donation',
  transfer: 'Free transfer',
};
const keyOf = (a: Asset) => a.kind + ':' + a.asset;
const percent = (value: number) => Number(value.toFixed(5)) + '%';
function shares(owners: Party[]) {
  const sum = owners.reduce((acc, p) => acc + Number(p.weight || 0), 0);
  return owners.map((p, i) => (
    <span key={p.id}>
      {i > 0 && ' / '}
      <Person name={p.username} id={p.id} /> ·{' '}
      {p.mg != null ? p.mg / 1000 + ' g' : percent(p.percent ?? (100 * Number(p.weight)) / sum)}
    </span>
  ));
}
function TransferForm({
  assets,
  users,
  today,
  onSave,
  busy,
  canPay,
}: {
  assets: Asset[];
  users: User[];
  today: string;
  onSave: (data: object) => void;
  busy: boolean;
  canPay: boolean;
}) {
  const [selection, setSelection] = useState('');
  const [seller, setSeller] = useState('');
  const [buyer, setBuyer] = useState('');
  const [quantity, setQuantity] = useState('');
  const [mode, setMode] = useState<Mode>('pending');
  const [date, setDate] = useState(today);
  const [price, setPrice] = useState('');
  const [count, setCount] = useState('2');
  const [due, setDue] = useState('');
  const chosen = assets.find((a) => keyOf(a) === selection);
  const source = chosen?.owners.find((o) => o.id === seller);
  const spool = chosen?.kind === 'spool';
  const free = mode === 'gift' || mode === 'transfer';
  const total = chosen?.owners.reduce((sum, o) => sum + Number(o.weight), 0) || 0;
  const moved = (Number(quantity) * Number(source?.weight)) / total;
  const dest = chosen?.owners.find((o) => o.id === buyer);
  const amount = free ? 0 : Math.round(Number(price) * 100);
  const n = mode === 'installments' ? Number(count) : 1;
  const request = useRef<{ key: string; id: string } | null>(null);
  return (
    <details className="asset-transfer-form">
      <summary className="btn primary">{i18n.t('New ownership transfer')}</summary>
      <form
        className="form"
        onSubmit={(e) => {
          e.preventDefault();
          if (!chosen || !source || busy) return;
          const data = {
            action: 'transfer',
            kind: chosen.kind,
            asset: chosen.asset,
            revision: chosen.revision,
            seller,
            buyer,
            quantity: Math.round(Number(quantity) * (spool ? 1000 : 100)),
            effective: date,
            mode,
            cents: amount,
            count: n,
            firstDue: mode === 'installments' ? due : date,
          };
          const key = JSON.stringify(data);
          if (request.current?.key !== key)
            request.current = {
              key,
              id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (v) => v.toString(16).padStart(2, '0')).join(
                ''
              ),
            };
          onSave({ ...data, id: request.current.id });
        }}
      >
        <label className="asset-field-wide">
          {i18n.t('Asset')}
          <select
            required
            value={selection}
            onChange={(e) => {
              setSelection(e.target.value);
              setSeller('');
              setBuyer('');
              setQuantity('');
            }}
          >
            <option value="">—</option>
            {assets.map((a) => (
              <option key={keyOf(a)} value={keyOf(a)}>
                {a.kind === 'printer' ? i18n.t('Printer') : i18n.t('Spool')} · {a.label}
              </option>
            ))}
          </select>
        </label>
        {chosen && (
          <>
            <p className="finance-caption asset-owners asset-field-wide">{shares(chosen.owners)}</p>
            <div className="form-row">
              <label>
                {i18n.t('Current owner')}
                <PersonSelect
                  required
                  value={seller}
                  onChange={(e) => {
                    setSeller(e.target.value);
                    setBuyer('');
                    setQuantity(spool ? '' : '100');
                  }}
                >
                  <option value="">—</option>
                  {chosen.owners.map((o) => (
                    <option data-person-name={o.username} data-person-id={o.id} key={o.id} value={o.id}>
                      {o.username}
                    </option>
                  ))}
                </PersonSelect>
              </label>
              <label>
                {i18n.t('New owner')}
                <PersonSelect required value={buyer} onChange={(e) => setBuyer(e.target.value)}>
                  <option value="">—</option>
                  {users
                    .filter((u) => u.id !== seller)
                    .map((u) => (
                      <option data-person-name={u.username} data-person-id={u.id} key={u.id} value={u.id}>
                        {u.username}
                      </option>
                    ))}
                </PersonSelect>
              </label>
            </div>
            {source && (
              <>
                <label className="asset-field-wide">
                  {spool
                    ? i18n.t('Reserve to transfer (g)')
                    : i18n.t('Percentage of the current owner’s stake (100 = entire stake)')}
                  <input
                    type="number"
                    required
                    min={spool ? 0.001 : 0.01}
                    max={spool ? Number(source.mg) / 1000 : 100}
                    step={spool ? 0.001 : 0.01}
                    value={quantity}
                    onChange={(e) => setQuantity(e.target.value)}
                  />
                </label>
                {buyer && Number(quantity) > 0 && (
                  <p className="asset-preview asset-field-wide">
                    {i18n.t('After transfer')} ·{' '}
                    <strong>
                      <Person name={source.username} id={source.id} />
                    </strong>{' '}
                    {spool
                      ? (Number(source.mg) - Math.round(Number(quantity) * 1000)) / 1000 + ' g'
                      : percent((100 * Number(source.weight)) / total - moved)}{' '}
                    →{' '}
                    <strong>
                      <Person name={users.find((u) => u.id === buyer)?.username} id={buyer} />
                    </strong>{' '}
                    {spool
                      ? ((dest?.mg || 0) + Math.round(Number(quantity) * 1000)) / 1000 + ' g'
                      : percent((100 * Number(dest?.weight || 0)) / total + moved)}
                  </p>
                )}
              </>
            )}
            <div className="form-row">
              <label>
                {i18n.t('Effective date')}
                <input type="date" required max={today} value={date} onChange={(e) => setDate(e.target.value)} />
              </label>
              <label>
                {i18n.t('Transfer terms')}
                <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                  {(Object.keys(modeNames) as Mode[])
                    .filter((m) => canPay || m !== 'paid')
                    .map((m) => (
                      <option key={m} value={m}>
                        {i18n.t(modeNames[m])}
                      </option>
                    ))}
                </select>
              </label>
            </div>
            {!free && (
              <label className="asset-field-wide">
                {i18n.t('Agreed price')} ({money(0)})
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                />
              </label>
            )}
            {mode === 'installments' && (
              <>
                <div className="form-row">
                  <label>
                    {i18n.t('Installments')}
                    <input
                      type="number"
                      min="2"
                      max={Math.min(120, amount || 120)}
                      required
                      value={count}
                      onChange={(e) => setCount(e.target.value)}
                    />
                  </label>
                  <label>
                    {i18n.t('First due date')}
                    <input type="date" min={date} required value={due} onChange={(e) => setDue(e.target.value)} />
                  </label>
                </div>
                {n >= 2 && amount >= n && (
                  <p className="finance-caption asset-preview asset-field-wide">
                    {n - (amount % n)} × {money(Math.floor(amount / n))}
                    {amount % n > 0 ? ' + ' + (amount % n) + ' × ' + money(Math.floor(amount / n) + 1) : ''}
                  </p>
                )}
              </>
            )}
            <div className="asset-transfer-actions asset-field-wide">
              <p className="finance-caption">{i18n.t('Ownership changes when saved. Prior entries stay unchanged.')}</p>
              <button className="btn primary" disabled={busy || !source || !buyer}>
                {i18n.t('Confirm ownership transfer')}
              </button>
            </div>
          </>
        )}
      </form>
    </details>
  );
}

export function AssetTransfers({ admin, canPay, users, revision, reload }: Props) {
  const [report, setReport] = useState<Report>();
  const [assets, setAssets] = useState<Asset[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => {
    let active = true;
    async function load() {
      const data = await api<Report>('/api/asset-transfers');
      const list: Asset[] = [];
      if (admin) {
        const [printers, spools] = await Promise.all([
          api<{ assets: { id: string; name: string; owners: Party[]; revision: number }[] }>('/api/printer-assets'),
          api<{ reserves: { spool: number; owner: string; ownerName: string; remaining: number }[] }>(
            '/api/spool-accounts'
          ),
        ]);
        for (const p of printers.assets)
          if (p.owners.length)
            list.push({
              kind: 'printer',
              asset: p.id,
              label: p.name + ' · ' + p.id,
              revision: p.revision,
              owners: p.owners,
            });
        for (const r of spools.reserves) {
          const asset = String(r.spool);
          let entry = list.find((a) => a.kind === 'spool' && a.asset === asset);
          if (!entry) {
            entry = {
              kind: 'spool',
              asset,
              label: '#' + asset,
              revision: data.events.find((e) => e.kind === 'spool' && e.asset === asset)?.revision || 0,
              owners: [],
            };
            list.push(entry);
          }
          if (r.remaining) entry.owners.push({ id: r.owner, username: r.ownerName, mg: r.remaining });
        }
      }
      if (active) {
        setReport(data);
        setAssets(list.filter((a) => a.owners.length));
        setBusy(false);
      }
    }
    load().catch((e) => {
      if (active) {
        setMessage(e.message);
        setBusy(false);
      }
    });
    return () => {
      active = false;
    };
  }, [admin, revision]);
  async function save(data: object) {
    if (busy) return;
    setBusy(true);
    setMessage('');
    try {
      await api('/api/asset-transfers', 'POST', data);
      setMessage(i18n.t('Entry recorded'));
      reload();
    } catch (e) {
      setBusy(false);
      setMessage((e as Error).message);
    }
  }
  return (
    <Panel className="finance-statement">
      <Panel.Title>{i18n.t('Ownership transfers')}</Panel.Title>
      <p className="finance-caption">
        {i18n.t(
          'Global settlement includes all unpaid installments, even future ones. Record each payment here only once.'
        )}
      </p>
      {message && <p role="status">{message}</p>}
      {report &&
        admin &&
        (assets.length ? (
          <TransferForm
            key={report.events.length}
            assets={assets}
            canPay={canPay}
            users={users}
            today={report.today}
            busy={busy}
            onSave={save}
          />
        ) : (
          <p>{i18n.t('Set printer owners or register a spool first.')}</p>
        ))}
      {report && !report.events.length && <p>{i18n.t('No transfers recorded.')}</p>}
      {report?.events.map((e) => (
        <TransferDetails key={e.id} movement={e} busy={busy} save={canPay ? save : undefined} />
      ))}
      {!!report?.history.length && (
        <details className="asset-history">
          <summary>{i18n.t('Printer ownership history')}</summary>
          {report.history.map((h) => (
            <div className="finance-review-row asset-history-row" key={h.printer + ':' + h.revision}>
              <div>
                {h.printer} · v{h.revision} · {new Date(h.created).toLocaleString(i18n.language)} ·{' '}
                <Person name={h.actorName} id={h.actor} />
                <p>{shares(h.owners)}</p>
              </div>
            </div>
          ))}
        </details>
      )}
    </Panel>
  );
}

export function TransferDetails({
  movement: e,
  busy = false,
  save,
  embedded = false,
}: {
  movement: Movement;
  busy?: boolean;
  save?: (data: object) => void;
  embedded?: boolean;
}) {
  return (
    <article className={embedded ? 'asset-movement embedded' : 'asset-movement'}>
      <header className="asset-movement-head">
        <div>
          <h4>{i18n.t(modeNames[e.mode])}</h4>
          <p className="asset-movement-asset">
            {e.kind === 'printer' ? i18n.t('Printer') : i18n.t('Spool')} {e.label} · {e.effective}
          </p>
        </div>
        <strong className="asset-movement-amount">{money(e.cents)}</strong>
      </header>
      <p className="asset-movement-parties">
        <strong>
          <Person name={e.sellerName} id={e.seller} />
        </strong>{' '}
        →{' '}
        <strong>
          <Person name={e.buyerName} id={e.buyer} />
        </strong>
        <span>
          {e.kind === 'printer'
            ? percent(e.quantity / 100) + ' ' + i18n.t('of the previous owner’s stake')
            : e.quantity / 1000 + ' g'}
        </span>
      </p>
      <p className="asset-movement-after">
        {i18n.t('After transfer')} · {shares(e.snapshot)}
      </p>
      <small>
        <Person name={e.actorName} id={e.actor} /> · {new Date(e.created).toLocaleString(i18n.language)}
      </small>
      {!!e.installments.length && (
        <details open={embedded}>
          <summary>
            {i18n.t('Outstanding')} · {money(e.installments.reduce((sum, i) => sum + (i.paidAt ? 0 : i.cents), 0))}
          </summary>
          <div className="table-wrap asset-installments-wrap">
            <table className="table asset-installments">
              <thead>
                <tr>
                  <th>#</th>
                  <th>{i18n.t('Due')}</th>
                  <th className="num">{i18n.t('Amount')}</th>
                  <th>{i18n.t('Status')}</th>
                  <th className="num">
                    <span className="visually-hidden">{i18n.t('Actions')}</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {e.installments.map((i) => (
                  <tr key={i.number} className={i.paidAt ? 'paid' : undefined}>
                    <td>#{i.number}</td>
                    <td>{i.due}</td>
                    <td className="num">{money(i.cents)}</td>
                    <td>
                      {i.paidAt ? (
                        <>
                          <span className="asset-status paid">{i18n.t('Paid')}</span>
                          <small className="finance-entry-id">
                            {new Date(i.paidAt).toLocaleDateString(i18n.language)} · {i.entry}
                          </small>
                        </>
                      ) : (
                        <span className="asset-status">{i18n.t('Pending')}</span>
                      )}
                    </td>
                    <td className="num">
                      {!i.paidAt && save && (
                        <button
                          className="btn small"
                          disabled={busy}
                          onClick={() => save({ action: 'pay', id: e.id, number: i.number })}
                        >
                          {i18n.t('Record payment')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      )}
    </article>
  );
}

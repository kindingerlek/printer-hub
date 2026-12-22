import { Person } from '../components/Avatar';
import { Button } from '../components/Button';
import { ExpenseDialog } from './ExpenseDialog';
import { useEffect, useState, useRef } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import type { User } from '../types';
import { Panel } from '../components/Panel';
import { money } from './types';
import { ActivityTable } from './StatementEntries';
import type { Entry } from './types';
import type { RecordItem } from './ExpenseHistory';

type Asset = { id: string; name: string; revision: number; owners: { id: string; username: string; weight: string }[] };
type Cost = {
  id: string;
  printer: string;
  name: string;
  category: string;
  created: number;
  description: string;
  totalCents: number;
  payer: string;
  payerName: string;
  owner: string;
  ownerName: string;
  weight: string;
  cents: number;
  reversed: number;
  expenseDetail: RecordItem;
};
type Report = { assets: Asset[]; costs: Cost[] };
type Props = { canExpense: boolean; admin: boolean; users: User[]; revision: number; reload: () => void };

type Owner = Asset['owners'][number];
const originalWeights = (owners: Owner[]) => Object.fromEntries(owners.map((o) => [o.id, o.weight]));

export function OwnershipTable({
  users,
  asset,
  onSaved,
  onBlocked,
}: {
  users: User[];
  asset: Asset;
  onSaved: (asset: Asset) => void;
  onBlocked: (blocked: boolean) => void;
}) {
  const [weights, setWeights] = useState(() => originalWeights(asset.owners));
  const [active, setActive] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [saved, setSaved] = useState(false);
  const table = useRef<HTMLTableElement>(null);
  const pending = useRef(false);
  const original = originalWeights(asset.owners);
  const read = (id: string) => (weights[id] ?? '').trim().replace(',', '.');
  const weightOf = (id: string) => (/^\d{1,18}(?:\.\d{1,9})?$/.test(read(id)) ? Number(read(id)) : 0);
  const sum = users.reduce((acc, u) => acc + weightOf(u.id), 0);
  const percent = new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 4 });

  useEffect(() => {
    // Some browsers keep focus on the input when a non-focusable element is clicked.
    const outside = (event: PointerEvent) => {
      const input = document.activeElement;
      if (
        input instanceof HTMLInputElement &&
        table.current?.contains(input) &&
        !table.current.contains(event.target as Node)
      )
        input.blur();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, []);

  async function commit() {
    if (pending.current) return;
    if (users.every((u) => read(u.id) === (original[u.id] ?? ''))) {
      setError('');
      onBlocked(false);
      return;
    }
    const owners = users.filter((u) => read(u.id)).map((u) => ({ id: u.id, username: u.username, weight: read(u.id) }));
    onBlocked(true);
    if (!owners.length || owners.some((o) => !weightOf(o.id))) {
      setError(i18n.t(owners.length ? 'Use a positive weight or leave the field blank.' : 'Select at least one owner'));
      return;
    }
    pending.current = true;
    setSaving(true);
    setError('');
    try {
      await api('/api/printer-assets', 'POST', {
        action: 'ownership',
        printer: asset.id,
        revision: asset.revision,
        owners: owners.map(({ id, weight }) => ({ id, weight })),
      });
      setWeights(originalWeights(owners));
      onSaved({ ...asset, revision: asset.revision + 1, owners });
      setSaved(true);
      onBlocked(false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return (
    <>
      <p className="finance-caption ownership-hint">
        {i18n.t(
          'Click a row to edit its weight. Use 1 for equal shares and leave non-owners blank. Changes save when you leave the fields.'
        )}
      </p>
      <div className="table-wrap">
        <table
          ref={table}
          className="table ownership-table"
          aria-label={i18n.t('Set ownership')}
          aria-busy={saving}
          onBlur={(e) => {
            if (e.relatedTarget instanceof HTMLInputElement && e.currentTarget.contains(e.relatedTarget)) return;
            setActive(null);
            void commit();
          }}
        >
          <thead>
            <tr>
              <th scope="col">{i18n.t('Member')}</th>
              <th scope="col" className="num">
                {i18n.t('Ownership share')}
              </th>
              <th scope="col" className="num">
                {i18n.t('Weight')}
              </th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr
                key={u.id}
                onMouseDown={(e) => {
                  if (e.button !== 0 || e.target instanceof HTMLInputElement) return;
                  e.preventDefault();
                  e.currentTarget.querySelector('input')?.focus();
                }}
                onClick={(e) => e.currentTarget.querySelector('input')?.focus()}
              >
                <th scope="row">
                  <Person name={u.username} id={u.id} />
                </th>
                <td className="num">{sum && weightOf(u.id) ? percent.format(weightOf(u.id) / sum) : '—'}</td>
                <td className="num">
                  <input
                    name={'weight-' + u.id}
                    aria-label={i18n.t('Weight for {{name}}', { name: u.username })}
                    type="text"
                    inputMode="decimal"
                    placeholder="—"
                    autoComplete="off"
                    disabled={saving}
                    readOnly={active !== u.id}
                    value={weights[u.id] ?? ''}
                    onFocus={(e) => {
                      setActive(u.id);
                      setSaved(false);
                      e.currentTarget.select();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.currentTarget.blur();
                      }
                    }}
                    onChange={(e) => {
                      setWeights({ ...weights, [u.id]: e.target.value });
                      setError('');
                    }}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {error && (
        <p role="alert" className="ownership-error">
          {error}
        </p>
      )}
      <div role="status" className="finance-caption ownership-status">
        {saving ? i18n.t('Saving…') : saved ? i18n.t('Saved') : ''}
      </div>
    </>
  );
}

export function PrinterAssets({ admin, users, revision, reload, canExpense }: Props) {
  const [blocked, setBlocked] = useState(false);
  const [expense, setExpense] = useState<string>();
  const [report, setReport] = useState<Report>();
  const [error, setError] = useState('');
  const [selected, setSelected] = useState('');
  useEffect(() => {
    let active = true;
    api<Report>('/api/printer-assets')
      .then((r) => {
        if (active) {
          setReport(r);
          setError('');
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  if (error) return <p role="alert">{error}</p>;
  if (!report) return null;
  const choices = new Map(report.assets.map((a) => [a.id, a.name]));
  for (const c of report.costs) if (!choices.has(c.printer)) choices.set(c.printer, c.name);
  const id = choices.has(selected) ? selected : choices.keys().next().value;
  const asset = report.assets.find((a) => a.id === id);
  const costs = report.costs.filter((c) => c.printer === id);
  const weight = asset?.owners.reduce((sum, o) => sum + Number(o.weight), 0) || 0;
  return (
    <Panel className="finance-statement">
      <Panel.Header className="finance-card-head">
        <div>
          <Panel.Title>{i18n.t('Printer ownership')}</Panel.Title>
          <p>
            {i18n.t(
              'Owners share costs according to their stakes. The payer receives the other shares in global settlement.'
            )}
          </p>
        </div>
        {id && (
          <select
            aria-label={i18n.t('Printer')}
            value={id}
            onChange={(e) => {
              setSelected(e.target.value);
              setBlocked(false);
            }}
          >
            {Array.from(choices, ([key, label]) => (
              <option key={key} value={key}>
                {label} · {key}
              </option>
            ))}
          </select>
        )}
      </Panel.Header>
      {!id && <p>{i18n.t('No printer assets to show.')}</p>}
      {!admin &&
        asset?.owners.map((o) => (
          <div className="finance-review-row" key={o.id}>
            <span>
              <Person name={o.username} id={o.id} />
            </span>
            <strong>{Number(((Number(o.weight) * 100) / weight).toFixed(4))}%</strong>
          </div>
        ))}
      {admin && asset && asset.owners.some((o) => !users.some((u) => u.id === o.id)) && (
        <p role="alert">
          {i18n.t('Existing owners who are not partners must be reviewed before editing.')}{' '}
          {asset.owners
            .filter((o) => !users.some((u) => u.id === o.id))
            .map((o) => (
              <Person key={o.id} name={o.username} id={o.id} />
            ))}
        </p>
      )}
      {admin && asset && (
        <OwnershipTable
          key={id}
          asset={asset}
          users={users}
          onBlocked={setBlocked}
          onSaved={(updated) =>
            setReport((old) => old && { ...old, assets: old.assets.map((a) => (a.id === updated.id ? updated : a)) })
          }
        />
      )}
      {admin && !users.length && <p role="status">{i18n.t('Mark partners in Settings → Users first.')}</p>}
      {canExpense && asset && (
        <Button disabled={blocked || !asset.owners.length} onClick={() => setExpense(asset.id)}>
          {i18n.t('Add expense')}
        </Button>
      )}
      {expense && (
        <ExpenseDialog
          initial={{ kind: 'printer', id: expense }}
          close={() => setExpense(undefined)}
          registered={() => {
            setExpense(undefined);
            reload();
          }}
        />
      )}
      {id && (
        <>
          <h3>{i18n.t('Cost history')}</h3>
          {!costs.length && <p className="finance-caption">{i18n.t('No costs recorded.')}</p>}
          <ActivityTable
            entries={costs
              .filter((c) => c.owner === c.payer)
              .filter((c, index, all) => all.findIndex((x) => x.id === c.id) === index)
              .map((c): Entry => ({
                id: 'expense:' + c.id,
                kind: c.category,
                description: [c.name, c.description].filter(Boolean).join(' · '),
                cents: c.totalCents,
                createdAt: c.created,
                detail: c.expenseDetail,
              }))}
          />
        </>
      )}
    </Panel>
  );
}

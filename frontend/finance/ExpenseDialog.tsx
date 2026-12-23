import { PersonSelect } from '../components/PersonSelect';
import { Person } from '../components/Avatar';
import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { askConfirm } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import i18n from '../i18n';
import { money } from './types';
import { categoryName } from './labels';

type Kind = 'none' | 'printer' | 'spool';
type Member = { id: string; weight: string };
type Partner = { id: string; username: string };
type Category = { id: string; name: string; scopes: Kind[] };
type Asset = { kind: Kind; id: string; label: string; revision?: number; ownership: Member[]; remaining?: Member[] };
type Options = { partners: Partner[]; assets: Asset[]; categories: Category[] };
const labels = { none: 'No asset', printer: 'Printer', spool: 'Spool' };
const kinds = Object.keys(labels) as Kind[];
declare global {
  interface Window {
    splitExpense: (total: number, members: Member[]) => { id: string; cents: number }[];
    sameAllocation: (a: Member[], b: Member[]) => boolean;
  }
}

function CategoryPicker({
  kind,
  items,
  value,
  choose,
  update,
}: {
  kind: Kind;
  items: Category[];
  value: string;
  choose: (id: string) => void;
  update: (list: Category[]) => void;
}) {
  const [search, setSearch] = useState('');
  const [scopes, setScopes] = useState<Kind[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dropdown = useRef<HTMLDetailsElement>(null);
  const visible = items.filter((c) => !c.scopes.length || c.scopes.includes(kind));
  const selected = visible.find((c) => c.id === value);
  function select(id: string) {
    choose(id);
    setSearch('');
    setScopes([]);
    setError('');
    if (dropdown.current) dropdown.current.open = false;
  }
  async function change(item?: Category) {
    if (busy || (!item && !search.trim())) return;
    if (
      item &&
      !(await askConfirm({
        message: i18n.t('Delete {{name}}? Existing entries will keep this category.', {
          name: categoryName(item.name),
        }),
        action: i18n.t('Delete'),
        danger: true,
      }))
    )
      return;
    // Typing the name of one that exists picks it, also when it's shown translated.
    const same = !item && visible.find((c) => categoryName(c.name).toLowerCase() === search.trim().toLowerCase());
    if (same) return select(same.id);
    setBusy(true);
    setError('');
    try {
      const result = await api<{ created?: Category; categories: Category[] }>(
        '/api/expense-categories',
        'POST',
        item ? { action: 'remove', id: item.id } : { action: 'create', name: search.trim(), scopes }
      );
      update(result.categories);
      if (item?.id === value) choose('');
      if (result.created) select(!scopes.length || scopes.includes(kind) ? result.created.id : '');
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <details
      ref={dropdown}
      className="category-picker"
      onToggle={(e) => {
        if (e.currentTarget.open) e.currentTarget.querySelector('input')?.focus();
      }}
    >
      <summary>
        {i18n.t('Category')} · {selected ? categoryName(selected.name) : i18n.t('Select a category')}
      </summary>
      <div className="category-menu">
        <input
          aria-label={i18n.t('Search or create a category')}
          placeholder={i18n.t('Search or create a category')}
          maxLength={80}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.preventDefault();
          }}
        />
        <div className="category-list">
          {visible
            .filter((c) => categoryName(c.name).toLowerCase().includes(search.trim().toLowerCase()))
            .map((c) => (
              <div key={c.id}>
                <button type="button" disabled={busy} aria-pressed={value === c.id} onClick={() => select(c.id)}>
                  {categoryName(c.name)}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={i18n.t('Delete {{name}}', { name: categoryName(c.name) })}
                  onClick={() => change(c)}
                >
                  <svg
                    width="16"
                    height="16"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                    fill="none"
                    strokeWidth="2"
                    aria-hidden="true"
                  >
                    <path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" />
                  </svg>
                </button>
              </div>
            ))}
        </div>
        {search.trim() && (
          <>
            <p className="finance-caption">
              {i18n.t('Choose where to use this category. Leave all unchecked for global use.')}
            </p>
            <div className="category-scopes">
              {kinds.map((s) => (
                <label className="check" key={s}>
                  <input
                    type="checkbox"
                    checked={scopes.includes(s)}
                    onChange={(e) => setScopes(e.target.checked ? [...scopes, s] : scopes.filter((k) => k !== s))}
                  />
                  {i18n.t(labels[s])}
                </label>
              ))}
            </div>
            <Button disabled={busy} onClick={() => change()}>
              + {i18n.t('Create category')} · {search.trim()}
            </Button>
          </>
        )}
        {error && <p role="alert">{error}</p>}
      </div>
    </details>
  );
}

export function parseAmount(value: string) {
  const raw = value
    .trim()
    .replace(/^(R\$|US\$|\$|€|£)\s*/, '')
    .trim();
  if (!/^(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(raw) && !/^\d+\.\d{1,2}$/.test(raw)) return 0;
  const [whole, decimal = ''] = (/^\d+\.\d{1,2}$/.test(raw) ? raw : raw.replace(/\./g, '').replace(',', '.')).split(
    '.'
  );
  const cents = Number(whole + decimal.padEnd(2, '0'));
  return Number.isSafeInteger(cents) ? cents : 0;
}

export function ExpenseDialog({
  initial,
  close,
  registered,
  initialPartners = [],
}: {
  initial?: { kind: Kind; id: string };
  close: () => void;
  registered: () => void;
  initialPartners?: Partner[];
}) {
  const [options, setOptions] = useState<Options>({ partners: initialPartners, assets: [], categories: [] });
  const [kind, setKind] = useState<Kind>(initial?.kind || 'none');
  const [id, setId] = useState(initial?.id || '');
  const [criterion, setCriterion] = useState<'ownership' | 'remaining'>('ownership');
  const [category, setCategory] = useState('');
  const [weights, setWeights] = useState<Record<string, string> | null>(null);
  const [reason, setReason] = useState('');
  const [amount, setAmount] = useState('');
  const [focused, setFocused] = useState(false);
  const [error, setError] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef<{ key: string; id: string } | null>(null);
  useEffect(() => {
    let active = true;
    api<Options>('/api/expense-options')
      .then((data) => {
        if (active) {
          setOptions(data);
          setLoaded(true);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  const target = options.assets.find((a) => a.kind === kind && a.id === id);
  const suggested =
    kind === 'none' ? options.partners.map((p) => ({ id: p.id, weight: '1' })) : target?.[criterion] || [];
  const eligible = suggested.length > 0 && suggested.every((m) => options.partners.some((p) => p.id === m.id));
  const values = weights ?? Object.fromEntries(suggested.map((m) => [m.id, m.weight]));
  const members = options.partners
    .map((p) => ({ id: p.id, weight: (values[p.id] || '').trim().replace(',', '.') }))
    .filter((m) => m.weight);
  const total = parseAmount(amount);
  const weightSum = members.reduce((sum, m) => sum + Number(m.weight), 0);
  let changed = false,
    invalid = false;
  const shares = new Map<string, number>();
  if (loaded && eligible && members.length) {
    try {
      for (const m of window.splitExpense(total, members)) shares.set(m.id, m.cents);
      changed = !window.sameAllocation(members, suggested);
    } catch {
      invalid = true;
    }
  }
  function reset() {
    setWeights(null);
    setReason('');
    setError('');
  }
  return (
    <Modal full className="wide expense-modal" titleId="expense-title" onClose={close} busy={busy}>
      <Modal.Body className="finance-dialog-content">
        <Modal.Header className="finance-dialog-head">
          <h3 id="expense-title">{i18n.t('Shared expense')}</h3>
          <Button variant="ghost" size="small" onClick={close} disabled={busy} aria-label={i18n.t('Close')}>
            ✕
          </Button>
        </Modal.Header>
        <form
          className="form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!loaded || busy || !eligible || invalid || !members.length || !category || !total) return;
            const form = new FormData(e.currentTarget);
            const data = {
              description: form.get('description'),
              paidBy: form.get('paidBy'),
              totalCents: total,
              kind,
              asset: target?.id ?? null,
              revision: target?.revision,
              criterion,
              categoryId: category,
              members,
              suggested,
              reason: changed ? reason.trim() : '',
            };
            const key = JSON.stringify(data);
            if (request.current?.key !== key)
              request.current = {
                key,
                id: Array.from(crypto.getRandomValues(new Uint8Array(16)), (n) => n.toString(16).padStart(2, '0')).join(
                  ''
                ),
              };
            setBusy(true);
            setError('');
            try {
              await api('/api/expenses', 'POST', { ...data, requestId: request.current.id });
              if (initial)
                window.dispatchEvent(new CustomEvent('hub:toast', { detail: { message: i18n.t('Entry recorded') } }));
              registered();
            } catch (e) {
              setError((e as Error).message);
              setBusy(false);
            }
          }}
        >
          <label>
            {i18n.t('Description')}
            <input name="description" required maxLength={200} autoFocus />
          </label>
          <div className="spool-fields">
            <label>
              {i18n.t('Asset type')}
              <select
                value={kind}
                onChange={(e) => {
                  setKind(e.target.value as Kind);
                  setId('');
                  setCriterion('ownership');
                  setCategory('');
                  reset();
                }}
              >
                {kinds.map((k) => (
                  <option key={k} value={k}>
                    {i18n.t(labels[k])}
                  </option>
                ))}
              </select>
            </label>
            {kind !== 'none' && (
              <label>
                {i18n.t(labels[kind])}
                <select
                  required
                  value={id}
                  onChange={(e) => {
                    setId(e.target.value);
                    reset();
                  }}
                >
                  <option value="">—</option>
                  {options.assets
                    .filter((a) => a.kind === kind)
                    .map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.label}
                        {kind === 'printer' ? ' · ' + a.id : ''}
                      </option>
                    ))}
                </select>
              </label>
            )}
          </div>
          {kind === 'spool' && (
            <label>
              {i18n.t('Allocation basis')}
              <select
                value={criterion}
                onChange={(e) => {
                  setCriterion(e.target.value as typeof criterion);
                  reset();
                }}
              >
                <option value="ownership">{i18n.t('Current ownership before consumption')}</option>
                <option value="remaining">{i18n.t('Remaining grams')}</option>
              </select>
            </label>
          )}
          <CategoryPicker
            key={kind}
            kind={kind}
            items={options.categories}
            value={category}
            choose={setCategory}
            update={(categories) => setOptions({ ...options, categories })}
          />
          <div className="spool-fields">
            <label>
              {i18n.t('Paid by')}
              <PersonSelect name="paidBy" required defaultValue="">
                <option value="">—</option>
                {options.partners.map((p) => (
                  <option data-person-name={p.username} data-person-id={p.id} value={p.id} key={p.id}>
                    {p.username}
                  </option>
                ))}
              </PersonSelect>
            </label>
            <label>
              {i18n.t('Total')}
              <input
                name="amount"
                inputMode="decimal"
                required
                placeholder={money(0)}
                value={focused || !total ? amount : money(total)}
                onFocus={(e) => {
                  setFocused(true);
                  e.target.select();
                }}
                onBlur={() => setFocused(false)}
                onChange={(e) => setAmount(e.target.value)}
              />
            </label>
          </div>
          {amount && !total && !focused && (
            <p role="alert">{i18n.t('Enter a positive amount with at most two decimal places.')}</p>
          )}
          {loaded && !options.partners.length && (
            <p role="alert">{i18n.t('No partners yet. An admin can enable Partner in Settings → Users.')}</p>
          )}
          {loaded && options.partners.length > 0 && !eligible && (kind === 'none' || id) && (
            <p role="alert">{i18n.t('Check partners and asset ownership')}</p>
          )}
          <fieldset className="finance-members">
            <legend>{i18n.t('Member weights')}</legend>
            <p className="finance-caption">{i18n.t('Leave blank to exclude a member.')}</p>
            <div className="finance-weights-wrap">
              <table className="table finance-weights">
                <thead>
                  <tr>
                    <th>{i18n.t('Member name')}</th>
                    <th className="num">{i18n.t('Ownership share')}</th>
                    <th className="num">{i18n.t('Weight')}</th>
                    <th className="num">{i18n.t('Computed value')}</th>
                  </tr>
                </thead>
                <tbody>
                  {options.partners.map((p) => (
                    <tr key={p.id} onClick={(event) => event.currentTarget.querySelector('input')?.focus()}>
                      <td>
                        <Person name={p.username} id={p.id} />
                      </td>
                      <td className="num">
                        {!invalid && values[p.id] && weightSum
                          ? new Intl.NumberFormat(i18n.language, { style: 'percent', maximumFractionDigits: 2 }).format(
                              Number(values[p.id].replace(',', '.')) / weightSum
                            )
                          : '—'}
                      </td>
                      <td>
                        <input
                          inputMode="decimal"
                          aria-label={i18n.t('Weight for {{name}}', { name: p.username })}
                          value={values[p.id] || ''}
                          onChange={(e) => setWeights({ ...values, [p.id]: e.target.value })}
                        />
                      </td>
                      <td className="num finance-share">
                        {total && shares.has(p.id) ? money(shares.get(p.id)!) : '—'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {invalid && <p role="alert">{i18n.t('Enter positive weights with up to nine decimal places.')}</p>}
            {weights && (
              <Button size="small" onClick={reset}>
                {i18n.t('Restore suggested weights')}
              </Button>
            )}
          </fieldset>
          {changed && (
            <label>
              {i18n.t('Reason for changing the allocation')}
              <input required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
            </label>
          )}
          {error && <p role="alert">{error}</p>}
          <Modal.Actions>
            <Button disabled={busy} onClick={close}>
              {i18n.t('Cancel')}
            </Button>
            <Button
              variant="primary"
              type="submit"
              disabled={
                !loaded ||
                busy ||
                !category ||
                !total ||
                !eligible ||
                !members.length ||
                invalid ||
                (changed && !reason.trim())
              }
            >
              {i18n.t('Record expense')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}

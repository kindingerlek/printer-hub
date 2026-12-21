import type { Report } from './SpoolsPage';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import i18n from '../i18n';
import type { User } from '../types';
import { formatMoney as money } from '../currency';

export type Vendor = { id: number; name: string; comment?: string; empty_spool_weight?: number };
export type Filament = {
  id: number;
  name?: string;
  material?: string;
  density?: number;
  diameter?: number;
  vendor?: Vendor;
  article_number?: string;
  weight?: number;
  spool_weight?: number;
  color_hex?: string;
};
export type InventorySpool = {
  buyers?: { id: string; username: string }[];
  id: number;
  filament: Filament;
  initial_weight?: number;
  remaining_weight?: number;
  spool_weight?: number;
  location?: string;
  lot_nr?: string;
  price?: number;
  comment?: string;
  first_used?: string;
  last_used?: string;
  archived: boolean;
};
export function filamentName(f: Filament) {
  return [f.vendor?.name, f.material, f.name].filter(Boolean).join(' · ') || 'Filament #' + f.id;
}
export function spoolFields(s?: InventorySpool) {
  const initial = String(s?.initial_weight ?? s?.filament.weight ?? s?.remaining_weight ?? 1000);
  return {
    filamentId: String(s?.filament.id ?? ''),
    initialWeight: initial,
    remainingWeight: String(s?.remaining_weight ?? initial),
    spoolWeight: String(s?.spool_weight ?? ''),
    price: String(s?.price ?? ''),
    location: s?.location ?? '',
    lotNumber: s?.lot_nr ?? '',
    comment: s?.comment ?? '',
    firstUsed: s?.first_used?.slice(0, 10) ?? '',
    lastUsed: s?.last_used?.slice(0, 10) ?? '',
  };
}
export function SpoolDialog({
  users,
  buyers = users,
  close,
  registered,
  link,
  existing,
  current = [],
  preset,
}: {
  users: User[];
  buyers?: User[];
  close: () => void;
  registered: (id?: number) => void;
  preset?: Filament;
  link?: InventorySpool;
  existing?: NonNullable<Report['contributions']>[number];
  current?: Report['reserves'];
}) {
  const t = (key: string) => i18n.t(key);
  const [fields, setFields] = useState(() => {
    const fields = spoolFields(link);
    if (existing)
      return { ...fields, price: '', remainingWeight: String(current.reduce((sum, r) => sum + r.remaining, 0) / 1000) };
    if (!preset) return fields;
    const grams = String(preset.weight ?? 1000);
    return {
      ...fields,
      filamentId: String(preset.id),
      initialWeight: grams,
      remainingWeight: grams,
      spoolWeight: String(preset.spool_weight ?? ''),
    };
  });
  const [custom, setCustom] = useState({
    name: '',
    material: 'PLA',
    density: '1.24',
    diameter: '1.75',
    color: '#3682bf',
  });
  const [filaments, setFilaments] = useState<Filament[]>([]);
  const candidates = users.length ? users : buyers.filter((user) => user.role !== 'viewer');
  const [buyerId, setBuyerId] = useState(candidates.length === 1 ? candidates[0].id : '');
  const selectBuyer = !link;
  const [step, setStep] = useState(preset ? 1 : 0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [created, setCreated] = useState<number>();
  const [existingShares, setExistingShares] = useState(String(existing?.shares ?? ''));
  const [existingValue, setExistingValue] = useState('');
  type Allocation = { id: string; remaining: number; paid: number; basis: number }[];
  const [preview, setPreview] = useState<Allocation>();
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [byShares, setByShares] = useState(existing?.shares != null);
  const [quotas, setQuotas] = useState<Record<string, string>>({});
  const values = byShares ? quotas : amounts;
  const owners = users
    .filter((u) => Number(values[u.id]) > 0)
    .map(({ id }) => ({ id, weight: String(Number(values[id])) }));
  const total = byShares
    ? Math.round(Number(fields.price) * 100)
    : owners.reduce((sum, o) => sum + Math.round(Number(o.weight) * 100), 0);
  const purchasePrice = owners.length && (!byShares || fields.price !== '') ? total / 100 : fields.price;
  const grams = Number(Number(fields.remainingWeight).toFixed(3));
  const weights = byShares
    ? owners
    : owners.map((o) => ({ id: o.id, weight: String(Math.round(Number(o.weight) * 100)) }));
  const validWeights =
    Number.isSafeInteger(total) &&
    total >= 0 &&
    grams >= 0 &&
    grams <= 100000 &&
    weights.length > 0 &&
    weights.every((o) => /^\d{1,18}(?:\.\d{1,9})?$/.test(o.weight) && Number(o.weight) > 0);
  const reserves = validWeights ? window.splitExpense(Math.round(grams * 1000), weights) : [];
  const costs = !validWeights
    ? []
    : byShares
      ? window.splitExpense(total, weights)
      : weights.map((o) => ({ id: o.id, cents: Number(o.weight) }));
  useEffect(() => {
    if (link) return;
    let active = true;
    api<Filament[]>('/api/spoolman/filaments')
      .then((list) => {
        if (active) setFilaments(list);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [link]);
  const isCustom = fields.filamentId === 'new';
  const selected =
    filaments.find((f) => String(f.id) === fields.filamentId) ??
    (String(preset?.id) === fields.filamentId ? preset : undefined);
  const stages = link ? ['Owner contributions'] : ['Filament', 'Spool details', 'Purchase'];
  const last = step === stages.length - 1;
  const title = link ? 'Add contributions' : 'Register spool';
  function field(
    key: keyof typeof fields,
    label: string,
    type = 'text',
    options: React.InputHTMLAttributes<HTMLInputElement> = {}
  ) {
    return (
      <label>
        {t(label)}
        <input
          name={key}
          type={type}
          value={fields[key]}
          {...options}
          onChange={(e) => {
            const value = e.target.value;
            setFields({
              ...fields,
              [key]: value,
              ...(key === 'initialWeight' && fields.remainingWeight === fields.initialWeight
                ? { remainingWeight: value }
                : {}),
            });
          }}
        />
      </label>
    );
  }
  const weight = { min: 0, max: 100000, step: 'any' };
  const form = (
    <form
      className="form"
      onChange={() => {
        setPreview(undefined);
        setError('');
      }}
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy) return;
        setError('');
        if (!last) {
          setStep(step + 1);
          return;
        }
        if (!link && !created && !buyerId) {
          setError(t('Select a buyer'));
          return;
        }
        if (owners.length && grams < 0.001) {
          setError(t('Contributions require at least 0.001 g remaining.'));
          return;
        }
        if (owners.length && (!validWeights || (!existing && reserves.some((r) => !r.cents)))) {
          setError(t('Reserve below one milligram'));
          return;
        }
        if (link && !owners.length) {
          setError(t('Enter at least one contribution'));
          return;
        }
        setBusy(true);
        try {
          let spool = link?.id ?? created;
          if (!spool) {
            let filamentId = fields.filamentId;
            if (isCustom) {
              const f = await api<Filament>('/api/spoolman/custom-filament', 'POST', {
                ...custom,
                weight: fields.initialWeight,
              });
              filamentId = String(f.id);
              setFilaments((prev) => [...prev, f]);
              setFields({ ...fields, filamentId });
            }
            const result = await api<{ id: number }>('/api/spoolman/spools', 'POST', {
              ...fields,
              filamentId,
              buyerId,
              price: purchasePrice,
            });
            spool = result.id;
            setCreated(spool);
          }
          if (spool && owners.length) {
            const result = await api<{ preview?: Allocation }>('/api/spool-accounts', 'POST', {
              action: existing ? 'contribute' : 'register',
              ...(existing
                ? {
                    revision: existing.revision,
                    preview: !preview,
                    expected: preview,
                    existingShares: Number(existingShares),
                    existingCents: Math.round(Number(existingValue) * 100),
                  }
                : {}),
              spool,
              grams,
              ...(byShares
                ? { mode: 'shares', totalCents: total, owners }
                : { mode: 'nominal', owners: costs.map(({ id, cents }) => ({ id, paid: cents })) }),
            });
            if (result.preview) {
              setPreview(result.preview);
              setBusy(false);
              return;
            }
          }
          registered(link ? undefined : spool);
        } catch (e) {
          setError((e as Error).message);
          setBusy(false);
        }
      }}
    >
      {!link && (
        <ol className="spool-steps">
          {stages.map((stage, i) => (
            <li key={stage} aria-current={step === i ? 'step' : undefined}>
              {i + 1}. {t(stage)}
            </li>
          ))}
        </ol>
      )}
      <fieldset key={step} disabled={busy} className="spool-stage">
        {!link && step === 0 ? (
          <>
            <label>
              {t('Filament')}
              <select
                required
                name="filamentId"
                value={fields.filamentId}
                onChange={(e) => {
                  const filamentId = e.target.value;
                  const f = filaments.find((item) => String(item.id) === filamentId);
                  const grams = String(f?.weight ?? 1000);
                  setFields({
                    ...fields,
                    filamentId,
                    initialWeight: grams,
                    remainingWeight: grams,
                    spoolWeight: String(f?.spool_weight ?? ''),
                  });
                }}
              >
                <option value="" disabled>
                  {t('Select a filament')}
                </option>
                <option value="new">+ {t('New filament')}</option>
                {filaments.map((f) => (
                  <option key={f.id} value={f.id}>
                    {filamentName(f)} {f.weight ? f.weight + ' g' : ''}
                  </option>
                ))}
              </select>
            </label>
            {isCustom && (
              <div className="spool-fields">
                {(
                  [
                    ['name', 'Name', 'text'],
                    ['material', 'Material', 'text'],
                    ['density', 'Density (g/cm³)', 'number'],
                    ['diameter', 'Diameter (mm)', 'number'],
                    ['color', 'Color', 'color'],
                  ] as const
                ).map(([key, label, type]) => (
                  <label key={key}>
                    {t(label)}
                    <input
                      required
                      type={type}
                      name={key}
                      maxLength={64}
                      pattern={type === 'text' ? '.*\\S.*' : undefined}
                      min="0.001"
                      max={key === 'density' ? 100 : 10}
                      step="any"
                      value={custom[key]}
                      onChange={(e) => setCustom({ ...custom, [key]: e.target.value })}
                    />
                  </label>
                ))}
              </div>
            )}
          </>
        ) : (
          <>
            {!link && (
              <strong>{isCustom ? custom.material + ' · ' + custom.name : selected && filamentName(selected)}</strong>
            )}
            {!last ? (
              <div className="spool-fields">
                {field('initialWeight', 'Initial weight (g)', 'number', { ...weight, min: 0.001, required: true })}
                {field('remainingWeight', 'Remaining weight (g)', 'number', {
                  ...weight,
                  max: fields.initialWeight,
                  required: true,
                })}
                {field('spoolWeight', 'Empty spool weight (g)', 'number', weight)}
                {field('location', 'Location', 'text', { maxLength: 64 })}
                {field('lotNumber', 'Lot number', 'text', { maxLength: 64 })}
                {field('firstUsed', 'First used', 'date', { max: fields.lastUsed })}
                {field('lastUsed', 'Last used', 'date', { min: fields.firstUsed })}
                <label style={{ gridColumn: '1 / -1' }}>
                  {t('Comment')}
                  <textarea
                    maxLength={900}
                    value={fields.comment}
                    onChange={(e) => setFields({ ...fields, comment: e.target.value })}
                  />
                </label>
              </div>
            ) : (
              <>
                {created && <p role="status">{t('Spool saved. Retry contributions only.')}</p>}
                {!!candidates.length && (
                  <fieldset className="finance-members contribution-fields">
                    <div className="contribution-top">
                      <strong>{t(existing ? 'New contribution' : 'Owner contributions')}</strong>
                      {!!users.length && (
                        <div className="seg contribution-toggle" role="group" aria-label={t('Contribution method')}>
                          {[true, false].map((shares) => (
                            <button
                              key={String(shares)}
                              type="button"
                              aria-pressed={byShares === shares}
                              onClick={() => {
                                setPreview(undefined);
                                setByShares(shares);
                                setError('');
                              }}
                            >
                              {t(shares ? 'Ownership share' : 'Amount')}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="contribution-options">
                      {link &&
                        !existing &&
                        field('remainingWeight', 'Remaining weight (g)', 'number', {
                          ...weight,
                          min: 0.001,
                          required: true,
                        })}
                      {existing && byShares && (
                        <label>
                          {t('Existing shares in total')}
                          <input
                            required
                            type="number"
                            min="0.001"
                            step="0.001"
                            max="1000000000"
                            value={existingShares}
                            onChange={(e) => setExistingShares(e.target.value)}
                          />
                        </label>
                      )}
                      {existing && !existing.cents && !byShares && (
                        <label>
                          {t('Value of existing stock for allocation only')}
                          <input
                            required
                            type="number"
                            min="0.01"
                            step="0.01"
                            max="1000000"
                            value={existingValue}
                            onChange={(e) => setExistingValue(e.target.value)}
                          />
                        </label>
                      )}
                      {byShares && (
                        <>
                          {field(
                            'price',
                            existing ? 'New contribution (optional)' : 'Purchase price (optional)',
                            'number',
                            {
                              min: 0,
                              max: 1000000,
                              step: '0.01',
                              readOnly: !!created,
                            }
                          )}
                        </>
                      )}
                    </div>
                    {!link && (
                      <p className="finance-caption">
                        {t('Select one buyer. Each partner with a contribution owns a share of the spool.')}
                      </p>
                    )}
                    {link && byShares && (
                      <p className="finance-caption">
                        {t(
                          existing
                            ? 'Enter the amount for the new shares only.'
                            : 'Use 1 each for equal shares. Without a price, reserves have zero cost.'
                        )}
                      </p>
                    )}
                    {existing && (
                      <p className="finance-caption">
                        {t('Remaining stock')} · {grams} g · {money(existing.cents)}
                      </p>
                    )}
                    <div className={selectBuyer ? 'contribution-grid with-buyer' : 'contribution-grid'}>
                      <div className="contribution-columns">
                        <span>{t(users.length ? 'Partner' : 'Name')}</span>
                        <span>{t(existing ? 'Already contributed' : 'Reserve')}</span>
                        <span tabIndex={0} data-help={t('Purchase contribution help')}>
                          {t(byShares ? 'Shares' : 'Amount')} ⓘ
                        </span>
                        {selectBuyer && (
                          <span tabIndex={0} data-help={t('Buyer help')}>
                            {t('Buyer')} ⓘ
                          </span>
                        )}
                      </div>
                      {candidates.map((u) => {
                        const reserve = reserves.find((r) => r.id === u.id);
                        const cost = costs.find((r) => r.id === u.id);
                        return (
                          <div key={u.id} className="spool-owner">
                            <span className="contributor-name">
                              <span aria-hidden="true">{u.username.slice(0, 1).toUpperCase()}</span>
                              {u.username}
                            </span>
                            <span className="contributor-balance">
                              {existing
                                ? money(current.find((o) => o.owner === u.id)?.paid ?? 0)
                                : reserve && cost
                                  ? reserve.cents / 1000 + ' g'
                                  : '—'}
                              {byShares && cost && <small>+ {money(cost.cents)}</small>}
                            </span>
                            <input
                              disabled={!users.length}
                              key={byShares ? 'shares' : 'nominal'}
                              aria-label={u.username + ' · ' + t(byShares ? 'Shares' : 'Amount')}
                              name={(byShares ? 'shares-' : 'paid-') + u.id}
                              type="number"
                              min={byShares ? 0.001 : 0.01}
                              max="1000000"
                              step={byShares ? 0.001 : 0.01}
                              placeholder={byShares ? '1' : '0,00'}
                              value={values[u.id] ?? ''}
                              onChange={(e) =>
                                (byShares ? setQuotas : setAmounts)({ ...values, [u.id]: e.target.value })
                              }
                            />
                            {selectBuyer && (
                              <label className="buyer-choice">
                                <input
                                  type="radio"
                                  name="buyerId"
                                  value={u.id}
                                  checked={buyerId === u.id}
                                  required
                                  disabled={!!created}
                                  aria-label={t('Buyer') + ' · ' + u.username}
                                  onChange={() => setBuyerId(u.id)}
                                />
                              </label>
                            )}
                          </div>
                        );
                      })}
                    </div>
                    <div className="contribution-total">
                      <span>
                        {t(link ? (existing ? 'New contributions' : 'Total') : 'Amount paid')}{' '}
                        {byShares &&
                          ' · ' +
                            Number(owners.reduce((sum, o) => sum + Number(o.weight), 0).toFixed(3)) +
                            ' ' +
                            t('Shares').toLowerCase()}
                      </span>
                      {!link && !byShares && !owners.length ? (
                        <input
                          aria-label={t('Purchase price (optional)')}
                          name="price"
                          type="number"
                          step="0.01"
                          min="0"
                          max="100000000"
                          value={fields.price}
                          readOnly={!!created}
                          placeholder="0,00"
                          onChange={(e) => setFields({ ...fields, price: e.target.value })}
                        />
                      ) : (
                        <strong aria-live="polite">{money(total)}</strong>
                      )}
                    </div>
                  </fieldset>
                )}
              </>
            )}
          </>
        )}
      </fieldset>
      {preview && (
        <div className="contribution-preview" role="status">
          <strong>{t('Balances after contribution')}</strong>
          {preview.map((r) => (
            <div key={r.id} className="finance-debt-row">
              <span>
                {users.find((u) => u.id === r.id)?.username ?? current.find((o) => o.owner === r.id)?.ownerName}
              </span>
              <strong>
                {r.remaining / 1000} g · {money(r.paid)}
              </strong>
            </div>
          ))}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <Modal.Actions>
        <Button disabled={busy} onClick={() => (created ? registered(created) : close())}>
          {t(created ? 'Close' : 'Cancel')}
        </Button>
        {step > 0 && !created && (
          <Button
            disabled={busy}
            onClick={() => {
              setError('');
              setStep(step - 1);
            }}
          >
            {t('Back')}
          </Button>
        )}
        <Button variant="primary" type="submit" disabled={busy}>
          {t(
            existing && !preview ? 'Preview allocation' : last ? (link || created ? 'Save' : 'Register spool') : 'Next'
          )}
        </Button>
      </Modal.Actions>
    </form>
  );
  if (link) return <div className="spool-dialog inline-contributions">{form}</div>;
  return (
    <Modal
      className="wide spool-dialog"
      titleId="spool-dialog-title"
      onClose={created ? () => registered(created) : close}
      busy={busy}
    >
      <Modal.Body className="finance-dialog-content">
        <Modal.Header className="finance-dialog-head">
          <h3 id="spool-dialog-title">{t(title)}</h3>
          <Button
            variant="ghost"
            size="small"
            aria-label={t('Close')}
            disabled={busy}
            onClick={created ? () => registered(created) : close}
          >
            ✕
          </Button>
        </Modal.Header>
        {form}
      </Modal.Body>
    </Modal>
  );
}

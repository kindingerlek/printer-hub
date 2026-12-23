import { PersonSelect } from '../components/PersonSelect';
import i18n from '../i18n';
import { formatNumber } from '../number';
import { useEffect, useState } from 'react';
import { Trans } from 'react-i18next';
import { api } from '../api';
import { may } from '../permissions';
import { thumbUrl } from '../library/types';
import { Button } from '../components/Button';
import { askConfirm } from '../components/ConfirmDialog';
import { Modal } from '../components/Modal';
import { SpoolSelect } from '../components/SpoolSelect';
import type { ControlPrinter, Slot, Spool } from '../control/types';

type Confirm = { name: string; file: string; confirm: () => void };
type Picture = { name: string; id: string };
type CatalogFilament = {
  id: string;
  manufacturer: string;
  name: string;
  material: string;
  color_hex?: string;
  weight: number;
  spool_weight?: number | null;
};
type Roll = { mode: 'new' | 'adjust'; state: ControlPrinter; slot: Slot; roll?: Spool };
export function RollDialog({ request, close }: { request: Roll; close: () => void }) {
  const { mode, state, slot, roll: initialRoll } = request,
    [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [roll, setRoll] = useState(initialRoll);
  const [external, setExternal] = useState<
    {
      id: number;
      remaining_weight: number | null;
      filament?: { name?: string; material?: string; color_hex?: string | null; vendor?: { name?: string } | null };
    }[]
  >([]);
  const [externalId, setExternalId] = useState('');
  const [spoolmanStatus, setSpoolmanStatus] = useState<'loading' | 'ready' | 'unconfigured' | 'unavailable'>('loading');
  const [configured, setConfigured] = useState(false);
  const [filaments, setFilaments] = useState<
    {
      id: number;
      name: string | null;
      material: string | null;
      color_hex?: string | null;
      weight?: number | null;
      spool_weight?: number | null;
      vendor?: { name: string } | null;
    }[]
  >([]);
  const [buyers, setBuyers] = useState<{ id: string; username: string }[]>([]);
  const [query, setQuery] = useState('');
  const [catalog, setCatalog] = useState<CatalogFilament[]>([]);
  const [catalogPage, setCatalogPage] = useState(0);
  const [catalogError, setCatalogError] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [customFilamentId, setCustomFilamentId] = useState<number | null>(null);
  const [selection, setSelection] = useState('');
  const [pickerOpen, setPickerOpen] = useState(true);
  const [selectedCatalog, setSelectedCatalog] = useState<CatalogFilament | null>(null);
  const [amountMode, setAmountMode] = useState('full');
  const [createdId, setCreatedId] = useState<number | null>(null);
  const [creationUncertain, setCreationUncertain] = useState(false);
  useEffect(() => {
    if (mode !== 'new') return;
    let active = true;
    let sequence = 0;
    const refresh = () => {
      const current = ++sequence;
      api<{ configured: boolean; spools: typeof external }>('/api/spoolman')
        .then((result) => {
          if (!active || current !== sequence) return;
          setExternal(result.spools);
          setConfigured(result.configured);
          setSpoolmanStatus(result.configured ? 'ready' : 'unconfigured');
          if (result.configured && may('inventory:manage')) {
            api<typeof buyers>('/api/spoolman/buyers')
              .then((items) => {
                if (active && current === sequence) setBuyers(items);
              })
              .catch(() => {});
            api<typeof filaments>('/api/spoolman/filaments')
              .then((items) => {
                if (active && current === sequence) setFilaments(items);
              })
              .catch(() => {
                if (active && current === sequence) setError(i18n.t('Could not load Spoolman filaments'));
              });
          }
        })
        .catch(() => {
          if (active && current === sequence) setSpoolmanStatus('unavailable');
        });
    };
    refresh();
    window.addEventListener('hub:spoolman-change', refresh);
    return () => {
      active = false;
      window.removeEventListener('hub:spoolman-change', refresh);
    };
  }, [mode]);
  useEffect(() => {
    if (!initialRoll) return;
    const refresh = () =>
      setRoll(window.ControlBridge?.spools().find((item) => item.id === initialRoll.id) || initialRoll);
    window.addEventListener('hub:spools', refresh);
    return () => window.removeEventListener('hub:spools', refresh);
  }, [initialRoll]);
  useEffect(() => {
    if (externalId !== 'create') return;
    let active = true;
    setCatalogLoading(true);
    const timer = setTimeout(() => {
      api<CatalogFilament[]>(`/api/spoolman/catalog?query=${encodeURIComponent(query)}&offset=${catalogPage * 30}`)
        .then((items) => {
          if (active) {
            setCatalog(items);
            setCatalogLoading(false);
            setCatalogError('');
          }
        })
        .catch(() => {
          if (active) {
            setCatalog([]);
            setCatalogLoading(false);
            setCatalogError(i18n.t('SpoolmanDB is unavailable'));
          }
        });
    }, 300);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [externalId, query, catalogPage]);
  const selectedLocal = filaments.find((item) => String(item.id) === selection);
  const selectedColor = selectedCatalog?.color_hex || selectedLocal?.color_hex;
  const selectedWeight = selectedCatalog?.weight ?? selectedLocal?.weight;
  const where = slot.single ? state.name : `${state.name}, slot ${slot.index + 1}`;
  const hex = (color?: number[] | null) =>
    '#' + (color || [204, 204, 204]).map((value) => Math.round(value).toString(16).padStart(2, '0')).join('');
  const selectedSpoolUnavailable =
    externalId !== '' &&
    externalId !== 'local' &&
    externalId !== 'create' &&
    !external.some((item) => String(item.id) === externalId);
  const capacity =
    roll?.capacityGrams && [1000, 750, 500, 250, 2000, 3000].includes(roll.capacityGrams) ? roll.capacityGrams : 1000;
  return (
    <Modal full titleId="roll-title" onClose={close} busy={busy} className="roll-dialog">
      <Modal.Body className="form">
        <h3 id="roll-title">{mode === 'new' ? i18n.t('New roll') : i18n.t('Adjust roll')}</h3>
        <p className="dlg-hint">
          {mode === 'new'
            ? i18n.t('Loaded into {{where}}.', {
                where,
              })
            : i18n.t('{{where}}: estimated {{remaining}} g left of {{capacity}} g.', {
                where,
                remaining: formatNumber(roll?.remainingGrams),
                capacity: formatNumber(roll?.capacityGrams),
              })}
        </p>
        <form
          className="roll-form"
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            if (mode === 'new') {
              const description =
                externalId === 'create'
                  ? selection === 'custom'
                    ? `${data.get('customName') || i18n.t('Custom filament')} · ${data.get('customMaterial') || ''}`
                    : selectedCatalog
                      ? `${selectedCatalog.manufacturer} · ${selectedCatalog.name} · ${selectedCatalog.material}`
                      : `${selectedLocal?.vendor?.name || ''} · ${selectedLocal?.name || selectedLocal?.material || ''}`
                  : externalId === 'local'
                    ? `${data.get('material') || i18n.t('Unknown')} · ${data.get('brand') || i18n.t('Local roll')}`
                    : `Spoolman #${externalId} · ${external.find((item) => String(item.id) === externalId)?.filament?.name || ''}`;
              if (
                !(await askConfirm({
                  message: i18n.t(
                    'Set {{roll}} in {{where}}?\n\nConfirm this matches the roll physically loaded in the machine.',
                    { roll: description, where }
                  ),
                  action: i18n.t('Confirm'),
                }))
              )
                return;
            }
            setBusy(true);
            setError('');
            try {
              if (mode === 'new') {
                const color = String(data.get('color'));
                if (externalId === 'create') {
                  let spoolId = createdId;
                  if (!spoolId) {
                    const initial = Number(data.get('initialWeight'));
                    const amount = Number(data.get('amount'));
                    const tare = Number(data.get('spoolWeight'));
                    const remaining =
                      amountMode === 'full'
                        ? initial
                        : amountMode === 'used'
                          ? initial - amount
                          : amountMode === 'measured'
                            ? amount - tare
                            : amount;
                    if (
                      remaining < 0 ||
                      remaining > initial ||
                      (amountMode === 'measured' && data.get('spoolWeight') === '')
                    )
                      throw new Error(i18n.t('Invalid remaining weight'));
                    let filamentId = customFilamentId || Number(selection);
                    if (selection === 'custom' && !customFilamentId) {
                      try {
                        const custom = await api<{ id: number }>('/api/spoolman/custom-filament', 'POST', {
                          name: data.get('customName'),
                          material: data.get('customMaterial'),
                          density: data.get('customDensity'),
                          diameter: data.get('customDiameter'),
                          weight: data.get('initialWeight'),
                          color: data.get('customColor'),
                        });
                        filamentId = custom.id;
                        setCustomFilamentId(custom.id);
                      } catch (err) {
                        setCreationUncertain(true);
                        throw err;
                      }
                    }
                    if (selectedCatalog) {
                      const imported = await api<{ id: number }>('/api/spoolman/import-filament', 'POST', {
                        id: selectedCatalog.id,
                      });
                      filamentId = imported.id;
                    }
                    try {
                      const created = await api<{ id: number }>('/api/spoolman/spools', 'POST', {
                        filamentId,
                        initialWeight: data.get('initialWeight'),
                        remainingWeight: remaining,
                        buyerId: data.get('buyerId'),
                        spoolWeight: data.get('spoolWeight'),
                        lotNumber: data.get('lotNumber'),
                        firstUsed: data.get('firstUsed'),
                        lastUsed: data.get('lastUsed'),
                        comment: data.get('comment'),
                        price: data.get('price'),
                        location: data.get('location'),
                      });
                      spoolId = created.id;
                      setCreatedId(created.id);
                    } catch (err) {
                      setCreationUncertain(true);
                      throw err;
                    }
                  }
                  await api('/api/spools', 'POST', { printerId: state.id, slot: slot.index, spoolmanId: spoolId });
                } else if (externalId && externalId !== 'local')
                  await api('/api/spools', 'POST', {
                    printerId: state.id,
                    slot: slot.index,
                    spoolmanId: Number(externalId),
                  });
                else
                  await api('/api/spools', 'POST', {
                    printerId: state.id,
                    slot: slot.index,
                    capacityGrams: Number(data.get('capacity')),
                    remainingGrams: data.get('remaining') === '' ? undefined : Number(data.get('remaining')),
                    material: String(data.get('material') || '').trim() || null,
                    color: [1, 3, 5].map((index) => parseInt(color.slice(index, index + 2), 16)),
                    brand: String(data.get('brand') || '').trim() || null,
                  });
              } else
                await api(`/api/spools/${encodeURIComponent(roll!.id)}`, 'PATCH', {
                  remainingGrams: Number(data.get('adjust')),
                });
              if (mode === 'new') window.dispatchEvent(new Event('hub:roll-saved'));
              close();
            } catch (err) {
              setError((err as Error).message);
              setBusy(false);
            }
          }}
        >
          {mode === 'new' ? (
            <>
              {spoolmanStatus === 'loading' && (
                <p className="dlg-hint" role="status">
                  {i18n.t('Checking Spoolman…')}
                </p>
              )}
              {spoolmanStatus !== 'loading' && (
                <>
                  <div className="spool-field">
                    <span>{i18n.t('Choose a roll')}</span>
                    <SpoolSelect
                      label={i18n.t('Choose a roll')}
                      value={externalId}
                      disabled={!!createdId || creationUncertain}
                      change={setExternalId}
                      options={[
                        ...(configured
                          ? external.map((item) => ({
                              value: String(item.id),
                              name: item.filament?.name || item.filament?.material || i18n.t('Filament'),
                              detail: [`#${item.id}`, item.filament?.vendor?.name, item.filament?.material]
                                .filter(Boolean)
                                .join(' · '),
                              color: item.filament?.color_hex,
                              remaining: item.remaining_weight,
                            }))
                          : []),
                        ...(configured && may('inventory:manage')
                          ? [
                              {
                                value: 'create',
                                name: i18n.t('Create a roll in Spoolman'),
                                detail: i18n.t('Spoolman · recommended'),
                              },
                            ]
                          : []),
                        {
                          value: 'local',
                          name: i18n.t('Local roll (Printer Hub only)'),
                          detail: i18n.t('Other options'),
                        },
                      ]}
                    />
                  </div>
                  {spoolmanStatus === 'unconfigured' && (
                    <p className="dlg-hint">
                      {i18n.t('Connect Spoolman to use its inventory. A local roll is available as an alternative.')}
                    </p>
                  )}
                  {spoolmanStatus === 'unavailable' && (
                    <p className="dlg-hint" role="status">
                      {i18n.t('Spoolman is unavailable. A local roll is available as an alternative.')}
                    </p>
                  )}
                  {externalId === 'local' && (
                    <p className="roll-local-note">
                      <Trans
                        i18nKey="Local rolls are tracked only in Printer Hub and are not synced with Spoolman. We recommend using <spoolman>Spoolman</spoolman> to manage inventory."
                        components={{
                          spoolman:
                            configured && may('inventory:manage') ? (
                              <a
                                href="#roll-filament-heading"
                                onClick={(event) => {
                                  event.preventDefault();
                                  setExternalId('create');
                                }}
                              >
                                Spoolman
                              </a>
                            ) : (
                              <a href="https://github.com/Donkie/Spoolman" target="_blank" rel="noreferrer">
                                Spoolman
                              </a>
                            ),
                        }}
                      />
                    </p>
                  )}
                </>
              )}
              {selectedSpoolUnavailable && (
                <p className="err" role="alert">
                  {i18n.t('The selected Spoolman roll is no longer available. Choose another roll.')}
                </p>
              )}
              {externalId === 'create' && (
                <>
                  {createdId ? (
                    <p>
                      {i18n.t('Roll #{{id}} created in Spoolman. Save again to link it to this slot.', {
                        id: createdId,
                      })}
                    </p>
                  ) : (
                    <>
                      <section className="roll-section" aria-labelledby="roll-filament-heading">
                        <h4 id="roll-filament-heading">{i18n.t('Filament')}</h4>
                        <div className="roll-search">
                          {selection && (
                            <button
                              type="button"
                              className="roll-selected"
                              aria-expanded={pickerOpen}
                              aria-controls="roll-picker-options"
                              onClick={() => setPickerOpen(!pickerOpen)}
                            >
                              {selection === 'custom' ? (
                                <span className="roll-custom-icon">+</span>
                              ) : (
                                <span
                                  className="roll-swatch"
                                  style={{
                                    background: /^#?[0-9a-f]{6}$/i.test(selectedColor || '')
                                      ? `#${selectedColor!.replace('#', '')}`
                                      : undefined,
                                  }}
                                />
                              )}
                              <span className="roll-result-name">
                                <strong>
                                  {selection === 'custom'
                                    ? i18n.t('Custom filament')
                                    : selectedCatalog?.name ||
                                      selectedLocal?.name ||
                                      selectedLocal?.material ||
                                      `#${selection}`}
                                </strong>
                                <small>
                                  {selection === 'custom'
                                    ? i18n.t('Enter filament details manually')
                                    : `${selectedCatalog?.manufacturer || selectedLocal?.vendor?.name || i18n.t('Local catalog')} · ${selectedCatalog?.material || selectedLocal?.material || ''}`}
                                </small>
                              </span>
                              {selection !== 'custom' && (
                                <span className="roll-result-meta">
                                  {selectedWeight ? `${selectedWeight} g` : ''}{' '}
                                  <span className="roll-result-badge">
                                    {selectedCatalog ? 'SpoolmanDB' : i18n.t('Local')}
                                  </span>
                                </span>
                              )}
                              <span aria-hidden="true">{pickerOpen ? '▴' : '▾'}</span>
                            </button>
                          )}
                          {pickerOpen && (
                            <div id="roll-picker-options" className="roll-picker-options">
                              <label htmlFor="roll-filament-search">{i18n.t('Search filaments')}</label>
                              <input
                                id="roll-filament-search"
                                type="search"
                                value={query}
                                onChange={(event) => {
                                  setQuery(event.target.value);
                                  setCatalogPage(0);
                                }}
                                placeholder="PETG Anycubic"
                                autoComplete="off"
                              />
                              <div className="roll-results" aria-label={i18n.t('Filament search results')}>
                                {filaments
                                  .filter((item) =>
                                    query
                                      .toLowerCase()
                                      .trim()
                                      .split(/\s+/)
                                      .every((word) =>
                                        `${item.vendor?.name || ''} ${item.name || ''} ${item.material || ''}`
                                          .toLowerCase()
                                          .includes(word)
                                      )
                                  )
                                  .map((item) => (
                                    <button
                                      type="button"
                                      key={`local:${item.id}`}
                                      className="roll-result"
                                      aria-pressed={selection === String(item.id)}
                                      onClick={() => {
                                        setSelection(String(item.id));
                                        setSelectedCatalog(null);
                                        setCustomFilamentId(null);
                                        setPickerOpen(false);
                                      }}
                                    >
                                      <span
                                        className="roll-swatch"
                                        style={{
                                          background: /^#?[0-9a-f]{6}$/i.test(item.color_hex || '')
                                            ? `#${item.color_hex!.replace('#', '')}`
                                            : undefined,
                                        }}
                                      />
                                      <span className="roll-result-name">
                                        <strong>{item.name || item.material || i18n.t('Filament')}</strong>
                                        <small>
                                          {item.vendor?.name || i18n.t('Local catalog')} · {item.material}
                                        </small>
                                      </span>
                                      <span className="roll-result-meta">
                                        {item.weight ? `${item.weight} g` : ''}{' '}
                                        <span className="roll-result-badge">{i18n.t('Local')}</span>
                                      </span>
                                    </button>
                                  ))}
                                {!catalogLoading &&
                                  catalog.map((item) => (
                                    <button
                                      type="button"
                                      key={item.id}
                                      className="roll-result"
                                      aria-pressed={selection === `catalog:${item.id}`}
                                      onClick={() => {
                                        setSelection(`catalog:${item.id}`);
                                        setSelectedCatalog(item);
                                        setCustomFilamentId(null);
                                        setPickerOpen(false);
                                      }}
                                    >
                                      <span
                                        className="roll-swatch"
                                        style={{
                                          background: /^[0-9a-f]{6}$/i.test(item.color_hex || '')
                                            ? `#${item.color_hex}`
                                            : undefined,
                                        }}
                                      />
                                      <span className="roll-result-name">
                                        <strong>{item.name}</strong>
                                        <small>
                                          {item.manufacturer} · {item.material}
                                        </small>
                                      </span>
                                      <span className="roll-result-meta">
                                        {item.weight} g <span className="roll-result-badge">SpoolmanDB</span>
                                      </span>
                                    </button>
                                  ))}
                                {catalogLoading && (
                                  <p className="roll-search-status" role="status">
                                    {i18n.t('Searching…')}
                                  </p>
                                )}
                                {catalogError && (
                                  <p className="roll-search-status" role="alert">
                                    {catalogError}
                                  </p>
                                )}
                                {!catalogLoading && !catalogError && !catalog.length && (
                                  <p className="roll-search-status">{i18n.t('No SpoolmanDB results')}</p>
                                )}
                              </div>
                              <button
                                type="button"
                                className="roll-result roll-result-custom"
                                aria-pressed={selection === 'custom'}
                                onClick={() => {
                                  setSelection('custom');
                                  setSelectedCatalog(null);
                                  setCustomFilamentId(null);
                                  setPickerOpen(false);
                                }}
                              >
                                <span className="roll-custom-icon">+</span>
                                <span className="roll-result-name">
                                  <strong>{i18n.t('Create a custom filament')}</strong>
                                  <small>{i18n.t('Enter filament details manually')}</small>
                                </span>
                              </button>
                              <div className="roll-pagination">
                                <Button
                                  size="small"
                                  variant="ghost"
                                  disabled={catalogPage === 0 || catalogLoading}
                                  onClick={() => setCatalogPage(catalogPage - 1)}
                                >
                                  {i18n.t('Previous')}
                                </Button>
                                <span>
                                  {i18n.t('Page')} {catalogPage + 1}
                                </span>
                                <Button
                                  size="small"
                                  variant="ghost"
                                  disabled={catalog.length < 30 || catalogLoading}
                                  onClick={() => setCatalogPage(catalogPage + 1)}
                                >
                                  {i18n.t('Next')}
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                        {selection === 'custom' && !customFilamentId && (
                          <div className="roll-custom-fields">
                            <div className="form-row">
                              <label>
                                {i18n.t('Filament name')} <input name="customName" maxLength={64} required />
                              </label>
                              <label>
                                {i18n.t('Material')}{' '}
                                <input name="customMaterial" maxLength={64} placeholder="PLA" required />
                              </label>
                            </div>
                            <div className="form-row three">
                              <label>
                                {i18n.t('Density (g/cm³)')}{' '}
                                <input name="customDensity" type="number" min="0.01" max="100" step="any" required />
                              </label>
                              <label>
                                {i18n.t('Diameter (mm)')}{' '}
                                <input
                                  name="customDiameter"
                                  type="number"
                                  min="0.01"
                                  max="10"
                                  step="any"
                                  defaultValue="1.75"
                                  required
                                />
                              </label>
                              <label>
                                {i18n.t('Color')}{' '}
                                <input name="customColor" type="color" defaultValue="#cccccc" required />
                              </label>
                            </div>
                          </div>
                        )}
                      </section>
                      <section className="roll-section" aria-labelledby="roll-quantity-heading">
                        <h4 id="roll-quantity-heading">{i18n.t('Spool and filament')}</h4>
                        <div className="form-row" key={selectedCatalog?.id || selection}>
                          <label>
                            {i18n.t('Initial filament weight (g)')}{' '}
                            <input
                              name="initialWeight"
                              type="number"
                              min="0.01"
                              max="100000"
                              step="any"
                              defaultValue={selectedWeight || 1000}
                              required
                            />
                          </label>
                          <label>
                            {i18n.t('Empty spool weight (g)')}{' '}
                            <input
                              name="spoolWeight"
                              type="number"
                              min="0"
                              max="100000"
                              step="any"
                              defaultValue={selectedCatalog?.spool_weight ?? selectedLocal?.spool_weight ?? ''}
                            />
                          </label>
                        </div>
                        <label>
                          {i18n.t('Filament amount')}
                          <select value={amountMode} onChange={(event) => setAmountMode(event.target.value)}>
                            <option value="full">{i18n.t('Full')}</option>
                            <option value="used">{i18n.t('Used weight')}</option>
                            <option value="remaining">{i18n.t('Remaining weight')}</option>
                            <option value="measured">{i18n.t('Measured total weight')}</option>
                          </select>
                        </label>
                        {amountMode !== 'full' && (
                          <label>
                            {i18n.t('Weight (g)')} <input name="amount" type="number" min="0" step="any" required />
                          </label>
                        )}
                      </section>
                      <section className="roll-section" aria-labelledby="roll-purchase-heading">
                        <h4 id="roll-purchase-heading">{i18n.t('Purchase')}</h4>
                        <div className="form-row">
                          <label>
                            {i18n.t('Buyer')}
                            <PersonSelect name="buyerId" required defaultValue="">
                              <option value="" disabled>
                                {i18n.t('Select a buyer')}
                              </option>
                              {buyers.map((buyer) => (
                                <option
                                  data-person-name={buyer.username}
                                  data-person-id={buyer.id}
                                  key={buyer.id}
                                  value={buyer.id}
                                >
                                  {buyer.username}
                                </option>
                              ))}
                            </PersonSelect>
                          </label>
                          <label>
                            {i18n.t('Price (optional)')}{' '}
                            <input name="price" type="number" min="0" max="100000000" step="any" />
                          </label>
                        </div>
                      </section>
                      <section className="roll-section" aria-labelledby="roll-details-heading">
                        <h4 id="roll-details-heading">{i18n.t('Storage and details')}</h4>
                        <label>
                          {i18n.t('Location (optional)')} <input name="location" maxLength={64} />
                        </label>
                        <div className="form-row three">
                          <label>
                            {i18n.t('Lot number')} <input name="lotNumber" maxLength={64} />
                          </label>
                          <label>
                            {i18n.t('First used')} <input name="firstUsed" type="date" />
                          </label>
                          <label>
                            {i18n.t('Last used')} <input name="lastUsed" type="date" />
                          </label>
                        </div>
                        <label>
                          {i18n.t('Comment')} <textarea name="comment" maxLength={850} />
                        </label>
                      </section>
                    </>
                  )}
                </>
              )}
              {externalId === 'local' && (
                <>
                  <div className="form-row">
                    <label>
                      {i18n.t('Roll size')}{' '}
                      <select name="capacity" defaultValue={capacity}>
                        {[
                          [1000, '1 kg'],
                          [750, '750 g'],
                          [500, '500 g'],
                          [250, '250 g'],
                          [2000, '2 kg'],
                          [3000, '3 kg'],
                        ].map(([value, label]) => (
                          <option key={value} value={value}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      {i18n.t('Filament left (g)')}{' '}
                      <input name="remaining" type="number" min="0" max="10000" placeholder={i18n.t('Full roll')} />
                    </label>
                  </div>
                  <div className="form-row">
                    <label>
                      {i18n.t('Material')}{' '}
                      <input
                        name="material"
                        maxLength={40}
                        placeholder="PLA"
                        defaultValue={slot.type || roll?.material || ''}
                      />
                    </label>
                    <label>
                      {i18n.t('Color')}{' '}
                      <input name="color" type="color" defaultValue={hex(slot.color || roll?.color)} />
                    </label>
                  </div>
                  <label>
                    {i18n.t('Brand (optional)')} <input name="brand" maxLength={40} defaultValue={roll?.brand || ''} />
                  </label>
                </>
              )}
            </>
          ) : roll?.spoolmanId ? (
            <p>{i18n.t('This roll’s balance is managed in Spoolman.')}</p>
          ) : (
            <>
              <label>
                {i18n.t('Filament left on the roll (g)')}{' '}
                <input name="adjust" type="number" min="0" max="10000" defaultValue={roll?.remainingGrams ?? ''} />
              </label>
              <p className="dlg-hint">
                {i18n.t('Tip: weigh the roll and subtract the empty spool (about 200–250 g for most 1 kg rolls).')}
              </p>
            </>
          )}
          {error && (
            <p className="err" role="alert">
              {error}
            </p>
          )}
          <Modal.Actions>
            {mode === 'adjust' && roll && (
              <Button
                variant="ghost"
                disabled={busy}
                onClick={async () => {
                  if (
                    !(await askConfirm({
                      message: i18n.t('Stop tracking the roll in {{where}}?', { where }),
                      action: i18n.t('Remove roll'),
                      danger: true,
                    }))
                  )
                    return;
                  setBusy(true);
                  try {
                    await api(`/api/spools/${encodeURIComponent(roll.id)}`, 'DELETE');
                    close();
                  } catch (err) {
                    setError((err as Error).message);
                    setBusy(false);
                  }
                }}
              >
                {i18n.t('Remove roll')}
              </Button>
            )}
            <span className="grow" />
            <Button variant="ghost" disabled={busy} onClick={close}>
              {i18n.t('Cancel')}
            </Button>
            <Button
              type="submit"
              variant="primary"
              disabled={
                busy ||
                (mode === 'new' && !externalId) ||
                creationUncertain ||
                selectedSpoolUnavailable ||
                (externalId === 'create' && !createdId && (!selection || !buyers.length)) ||
                (mode === 'adjust' && !!roll?.spoolmanId)
              }
            >
              {i18n.t('Save')}
            </Button>
          </Modal.Actions>
        </form>
      </Modal.Body>
    </Modal>
  );
}
export function SharedDialogHost() {
  const [confirmation, setConfirmation] = useState<Confirm | null>(null),
    [picture, setPicture] = useState<Picture | null>(null),
    [roll, setRoll] = useState<Roll | null>(null);
  useEffect(() => {
    const openConfirm = (event: Event) => setConfirmation((event as CustomEvent<Confirm>).detail),
      openPicture = (event: Event) => setPicture((event as CustomEvent<Picture>).detail),
      openRoll = (event: Event) => setRoll((event as CustomEvent<Roll>).detail);
    window.addEventListener('hub:confirm-cancel', openConfirm);
    window.addEventListener('hub:picture', openPicture);
    window.addEventListener('hub:roll', openRoll);
    return () => {
      window.removeEventListener('hub:confirm-cancel', openConfirm);
      window.removeEventListener('hub:picture', openPicture);
      window.removeEventListener('hub:roll', openRoll);
    };
  }, []);
  return (
    <>
      {confirmation && (
        <Modal titleId="cancel-title" onClose={() => setConfirmation(null)}>
          <Modal.Body>
            <h3 id="cancel-title">
              {i18n.t('Cancel print on')} {confirmation.name}?
            </h3>
            <p>
              {confirmation.file || i18n.t('The current job')} {i18n.t("will be stopped. This can't be undone.")}
            </p>
            <Modal.Actions>
              <Button variant="ghost" onClick={() => setConfirmation(null)}>
                {i18n.t('Keep printing')}
              </Button>
              <Button
                variant="danger"
                onClick={() => {
                  setConfirmation(null);
                  confirmation.confirm();
                }}
              >
                {i18n.t('Cancel print')}
              </Button>
            </Modal.Actions>
          </Modal.Body>
        </Modal>
      )}
      {picture && (
        <Modal titleId="picture-title" onClose={() => setPicture(null)}>
          <Modal.Body>
            <h3 id="picture-title">{picture.name}</h3>
            <img className="td-img" alt="" src={thumbUrl(picture)} />
            <Modal.Actions>
              <Button variant="ghost" onClick={() => setPicture(null)}>
                {i18n.t('Close')}
              </Button>
            </Modal.Actions>
          </Modal.Body>
        </Modal>
      )}
      {roll && <RollDialog request={roll} close={() => setRoll(null)} />}
    </>
  );
}

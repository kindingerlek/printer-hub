import i18n from '../i18n';
import { SlidingThumb } from '../components/SlidingThumb';
import { useEffect, useState } from 'react';
import { api } from '../api';
import { may } from '../permissions';
import { Button } from '../components/Button';
import { Modal } from '../components/Modal';
import type { LibraryItem } from '../library/types';

type Profiles = {
  processes: string[];
  filaments: string[];
  imported?: string[];
  defaults: { process: string; filament: string; bedType?: string };
  bedTypes?: { label: string; value: string }[];
};
type ProjectColor = { index: number; color: string; type?: string; preset?: string };
type Extra = { id: string; name: string; copies: number };
const MAX_MODELS = 16,
  MAX_OBJECTS = 64;
const clampCopies = (value: unknown) => Math.max(1, Math.min(MAX_OBJECTS, Math.round(Number(value) || 1)));
type Result = LibraryItem & { nozzleTemp?: number };
type Saved = {
  printerId?: string;
  copies?: number;
  infill?: number;
  supports?: string;
  walls?: number;
  brim?: boolean;
  orient?: boolean;
  more?: Record<string, string>;
  byPrinter?: Record<string, { process: string; filament: string; bedType?: string }>;
};
const groups = {
  strength: ['infillPattern', 'topLayers', 'bottomLayers'],
  surface: ['seam', 'ironing', 'fuzzySkin'],
  support: ['supportAngle', 'supportWhere', 'brimWidth', 'skirtLoops'],
};
const labels: Record<string, string> = {
  infillPattern: 'Infill pattern',
  seam: 'Seam',
  ironing: 'Ironing',
  fuzzySkin: 'Fuzzy skin',
  supportWhere: 'Supports start from',
};
const choices: Record<string, [string, string][]> = {
  infillPattern: [
    ['grid', 'Grid'],
    ['gyroid', 'Gyroid'],
    ['cubic', 'Cubic'],
    ['adaptivecubic', 'Adaptive cubic'],
    ['honeycomb', 'Honeycomb'],
    ['triangles', 'Triangles'],
    ['lightning', 'Lightning'],
    ['rectilinear', 'Rectilinear'],
  ],
  seam: [
    ['aligned', 'Aligned'],
    ['nearest', 'Nearest'],
    ['back', 'Back'],
    ['random', 'Random'],
  ],
  ironing: [
    ['no ironing', 'Off'],
    ['topmost', 'Topmost surface'],
    ['top', 'All top surfaces'],
    ['solid', 'All solid layers'],
  ],
  fuzzySkin: [
    ['none', 'Off'],
    ['external', 'Outer walls'],
    ['allwalls', 'All walls'],
  ],
  supportWhere: [
    ['any', 'Anywhere'],
    ['plate', 'Build plate only'],
  ],
};
const numberFields: Record<string, [string, number, number]> = {
  topLayers: ['Top layers', 0, 30],
  bottomLayers: ['Bottom layers', 0, 30],
  supportAngle: ['Support overhangs steeper than (°)', 0, 90],
  brimWidth: ['Brim width (mm)', 1, 30],
  skirtLoops: ['Skirt loops', 0, 10],
};
function savedSettings(): Saved {
  try {
    return JSON.parse(localStorage.getItem('lastSlice') || '{}');
  } catch {
    return {};
  }
}
export function SliceDialog({
  model,
  preferredPrinter,
  close,
}: {
  model: LibraryItem;
  preferredPrinter?: string;
  close: () => void;
}) {
  const [saved] = useState(savedSettings),
    printers = (window.PrinterDashboard?.list() || []).filter((p) =>
      window.LibraryBridge.snapshot().slicer.printers.includes(p.id)
    );
  const [printerId, setPrinterId] = useState(
      () => printers.find((p) => p.id === (preferredPrinter || saved.printerId))?.id || printers[0]?.id || ''
    ),
    [profiles, setProfiles] = useState<Profiles | null>(null),
    [profileError, setProfileError] = useState(''),
    [process, setProcess] = useState(''),
    [filament, setFilament] = useState(''),
    [bedType, setBedType] = useState('');
  const [project, setProject] = useState<ProjectColor[]>([]),
    [projectLoading, setProjectLoading] = useState(() => /\.3mf$/i.test(model.name)),
    [tab, setTab] = useState<keyof typeof groups | 'basics'>('basics'),
    [more, setMore] = useState<Record<string, string>>(saved.more || {}),
    [copies, setCopies] = useState(saved.copies || 1),
    [extras, setExtras] = useState<Extra[]>([]),
    [infill, setInfill] = useState(saved.infill ?? 15),
    [supports, setSupports] = useState(saved.supports || 'off'),
    [walls, setWalls] = useState(saved.walls || 2),
    [brim, setBrim] = useState(!!saved.brim),
    [orient, setOrient] = useState(!!saved.orient),
    [vase, setVase] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [result, setResult] = useState<Result | null>(null);
  useEffect(() => {
    if (!printerId) return;
    let active = true;
    setProfiles(null);
    setProcess('');
    setFilament('');
    setProfileError('');
    api<Profiles>(`/api/slicer/profiles?printerId=${encodeURIComponent(printerId)}`)
      .then((data) => {
        if (!active) return;
        const memory = saved.byPrinter?.[printerId];
        setProfiles(data);
        setProcess(memory && data.processes.includes(memory.process) ? memory.process : data.defaults.process);
        setFilament(memory && data.filaments.includes(memory.filament) ? memory.filament : data.defaults.filament);
        setBedType(
          memory?.bedType && data.bedTypes?.some((b) => b.value === memory.bedType)
            ? memory.bedType
            : data.defaults.bedType || data.bedTypes?.[0]?.value || ''
        );
      })
      .catch((err: Error) => {
        if (active) setProfileError(err.message);
      });
    return () => {
      active = false;
    };
  }, [printerId]);
  useEffect(() => {
    if (!/\.3mf$/i.test(model.name)) return;
    let active = true;
    api<ProjectColor[]>(`/api/library/${encodeURIComponent(model.id)}/project`)
      .then((colors) => {
        if (active && colors.length) {
          setProject(colors);
          setCopies(1);
          setVase(false);
          // Its colors need the plate as it was saved.
          if (colors.length > 1) setExtras([]);
        }
      })
      .catch(() => {})
      .finally(() => {
        if (active) setProjectLoading(false);
      });
    return () => {
      active = false;
    };
  }, [model.id, model.name]);
  const printer = printers.find((p) => p.id === printerId),
    canPrint = !!printer?.online && !!printer.capabilities?.files && ['idle', 'completed'].includes(printer.status);
  // A project on its own prints its plate as saved; a one-color one can share.
  const keepProject = project.length > 1 || (project.length === 1 && !extras.length),
    ownCopies = vase || keepProject ? 1 : clampCopies(copies),
    total = ownCopies + extras.reduce((sum, extra) => sum + clampCopies(extra.copies), 0);
  const addable = (window.LibraryBridge.snapshot().library || [])
    .filter((item) => item.kind === 'model' && item.id !== model.id && !extras.some((extra) => extra.id === item.id))
    .sort((a, b) => a.name.localeCompare(b.name));
  const setOption = (key: string, value: string) => setMore((old) => ({ ...old, [key]: value }));
  const options = (list: string[]) => {
    const imported = new Set(profiles?.imported || []),
      mine = list.filter((value) => imported.has(value)),
      stock = list.filter((value) => !imported.has(value)),
      entries = (names: string[]) =>
        names.map((value) => (
          <option key={value} value={value}>
            {value.replace(/ @.*$/, '')}
          </option>
        ));
    return mine.length ? (
      <>
        <optgroup label={i18n.t('Imported')}>{entries(mine)}</optgroup>
        <optgroup label={i18n.t('Stock')}>{entries(stock)}</optgroup>
      </>
    ) : (
      entries(stock)
    );
  };
  const field = (key: string) =>
    choices[key] ? (
      <label key={key}>
        {i18n.t(labels[key])}
        <select
          value={more[key] || ''}
          disabled={
            (vase && ['ironing', 'supportWhere'].includes(key)) || (key === 'supportWhere' && supports === 'off')
          }
          onChange={(event) => setOption(key, event.target.value)}
        >
          <option value="">{i18n.t('From the preset')}</option>
          {choices[key].map(([value, label]) => (
            <option key={value} value={value}>
              {i18n.t(label)}
            </option>
          ))}
        </select>
      </label>
    ) : (
      <label key={key}>
        {i18n.t(numberFields[key][0])}
        <input
          type="number"
          min={numberFields[key][1]}
          max={numberFields[key][2]}
          placeholder={i18n.t('Preset')}
          disabled={
            (vase && ['topLayers', 'supportAngle'].includes(key)) ||
            (key === 'supportAngle' && supports === 'off') ||
            (key === 'brimWidth' && !brim)
          }
          value={more[key] || ''}
          onChange={(event) => setOption(key, event.target.value)}
        />
      </label>
    );
  const slice = async () => {
    if (!process || !filament || !printerId) return;
    const body = {
      printerId,
      process,
      filament,
      bedType: bedType || undefined,
      copies: ownCopies,
      ...(extras.length ? { extras: extras.map((e) => ({ id: e.id, copies: clampCopies(e.copies) })) } : {}),
      orient,
      options: {
        infill: Number(infill),
        supports,
        brim,
        walls: Number(walls) || 2,
        infillPattern: more.infillPattern || '',
        topLayers: more.topLayers || '',
        bottomLayers: more.bottomLayers || '',
        seam: more.seam || '',
        ironing: more.ironing || '',
        fuzzySkin: more.fuzzySkin || '',
        supportAngle: more.supportAngle || '',
        ...(more.supportWhere ? { supportBuildPlateOnly: more.supportWhere === 'plate' } : {}),
        brimWidth: more.brimWidth || '',
        skirtLoops: more.skirtLoops || '',
        vase,
      },
    };
    const memory = {
      printerId,
      copies: Number(copies) || 1,
      infill,
      supports,
      brim,
      walls,
      orient,
      more,
      byPrinter: { ...saved.byPrinter, [printerId]: { process, filament, bedType } },
    };
    try {
      localStorage.setItem('lastSlice', JSON.stringify(memory));
    } catch {
      /* storage unavailable */
    }
    setBusy(true);
    setError('');
    setTab('basics');
    try {
      setResult(await api<Result>(`/api/library/${encodeURIComponent(model.id)}/slice`, 'POST', body));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal full titleId="slice-title" onClose={close} busy={busy} className="slice-dialog">
      <Modal.Body className="form">
        <h3 id="slice-title">
          {i18n.t('Slice')} {model.name}
        </h3>
        {!result && (
          <>
            <div className="seg seg-full" role="tablist" aria-label={i18n.t('Slice settings')}>
              <SlidingThumb />
              {(['basics', 'strength', 'surface', 'support'] as const).map((name) => (
                <button key={name} type="button" role="tab" aria-selected={tab === name} onClick={() => setTab(name)}>
                  {i18n.t(name[0].toUpperCase() + name.slice(1))}{' '}
                  {name !== 'basics' && (
                    <span className="count">
                      {groups[name].filter((key) => more[key]).length + (name === 'surface' && vase ? 1 : 0) || ''}
                    </span>
                  )}
                </button>
              ))}
            </div>
            <div className="sd-panel" hidden={tab !== 'basics'}>
              <div className="form-row">
                <label>
                  {i18n.t('Printer')}{' '}
                  <select value={printerId} onChange={(event) => setPrinterId(event.target.value)}>
                    {printers.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  {i18n.t('Quality')}{' '}
                  <select value={process} onChange={(event) => setProcess(event.target.value)}>
                    {profiles ? (
                      options(profiles.processes)
                    ) : (
                      <option value="">{profileError || i18n.t('Loading…')}</option>
                    )}
                  </select>
                </label>
              </div>
              <div className="form-row">
                <label hidden={keepProject}>
                  {i18n.t('Filament')}{' '}
                  <select value={filament} onChange={(event) => setFilament(event.target.value)}>
                    {profiles && options(profiles.filaments)}
                  </select>
                </label>
                <label>
                  {i18n.t('Build plate')}{' '}
                  <select value={bedType} onChange={(event) => setBedType(event.target.value)}>
                    {profiles?.bedTypes?.map((bed) => (
                      <option key={bed.value} value={bed.value}>
                        {bed.label}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {keepProject && (
                <div className="sd-project">
                  <p className="pd-section">{i18n.t('Colors from this project')}</p>
                  <div className="sd-project-colors">
                    {project.map((color) => (
                      <span key={color.index} className="sd-color" title={color.preset || ''}>
                        <span className="swatch" style={{ background: color.color }} />
                        {color.index + 1} · {color.type || i18n.t('Filament')}
                      </span>
                    ))}
                  </div>
                  <p className="dlg-hint">
                    {i18n.t(
                      "The file's colors and part assignments are kept. You'll match them to your slots when you print."
                    )}
                  </p>
                </div>
              )}
              <div className="form-row">
                <label>
                  {i18n.t('Copies on the plate')}{' '}
                  <input
                    type="number"
                    min="1"
                    max="64"
                    value={keepProject ? 1 : copies}
                    disabled={vase || keepProject}
                    onChange={(event) => setCopies(Number(event.target.value))}
                  />
                </label>
                <label>
                  {i18n.t('Infill')} {infill}%
                  <input
                    type="range"
                    min="0"
                    max="100"
                    step="5"
                    value={infill}
                    disabled={vase}
                    onChange={(event) => setInfill(Number(event.target.value))}
                  />
                </label>
              </div>
              {project.length < 2 && !vase && (
                <div className="sd-plate">
                  <p className="pd-section">{i18n.t('Also on this plate')}</p>
                  {!!extras.length && (
                    <ul className="sd-plate-list">
                      {extras.map((extra) => (
                        <li key={extra.id} className="sd-plate-row">
                          <span className="sd-plate-name" title={extra.name}>
                            {extra.name}
                          </span>
                          <input
                            type="number"
                            min="1"
                            max={MAX_OBJECTS}
                            value={extra.copies || ''}
                            aria-label={i18n.t('Copies of {{name}}', { name: extra.name })}
                            onChange={(event) => {
                              const value = Number(event.target.value);
                              setExtras((old) => old.map((e) => (e.id === extra.id ? { ...e, copies: value } : e)));
                            }}
                          />
                          <Button
                            size="small"
                            variant="ghost"
                            title={i18n.t('Remove from the plate')}
                            aria-label={i18n.t('Remove {{name}} from the plate', { name: extra.name })}
                            onClick={() => setExtras((old) => old.filter((e) => e.id !== extra.id))}
                          >
                            ✕
                          </Button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <select
                    value=""
                    aria-label={i18n.t('Add another model to the plate')}
                    disabled={projectLoading || !addable.length || extras.length >= MAX_MODELS - 1}
                    onChange={(event) => {
                      const item = addable.find((entry) => entry.id === event.target.value);
                      if (item) setExtras((old) => [...old, { id: item.id, name: item.name, copies: 1 }]);
                    }}
                  >
                    <option value="">
                      {addable.length ? i18n.t('Choose from the library…') : i18n.t('No other models in the library')}
                    </option>
                    {addable.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.access && item.access !== 'owner' && item.ownerName
                          ? `${item.name} · ${item.ownerName}`
                          : item.name}
                      </option>
                    ))}
                  </select>
                  {!!extras.length && (
                    <p className={`dlg-hint sd-plate-total${total > MAX_OBJECTS ? ' err' : ''}`} role="status">
                      {total > MAX_OBJECTS
                        ? i18n.t('At most 64 objects fit on one plate.')
                        : i18n.t("{{models}} models, {{total}} objects in all. They're arranged automatically.", {
                            models: extras.length + 1,
                            total,
                          })}
                    </p>
                  )}
                </div>
              )}
              <div className="form-row">
                <label>
                  {i18n.t('Supports')}{' '}
                  <select value={supports} disabled={vase} onChange={(event) => setSupports(event.target.value)}>
                    <option value="off">{i18n.t('Off')}</option>
                    <option value="normal">{i18n.t('Normal (auto)')}</option>
                    <option value="tree">{i18n.t('Tree (auto)')}</option>
                  </select>
                </label>
                <label>
                  {i18n.t('Walls')}{' '}
                  <input
                    type="number"
                    min="1"
                    max="10"
                    value={walls}
                    disabled={vase}
                    onChange={(event) => setWalls(Number(event.target.value))}
                  />
                </label>
              </div>
              <label className="check">
                <input type="checkbox" checked={brim} onChange={(event) => setBrim(event.target.checked)} />{' '}
                {i18n.t('Brim')}
              </label>
              <label className="check">
                <input type="checkbox" checked={orient} onChange={(event) => setOrient(event.target.checked)} />{' '}
                {i18n.t('Auto-orient the model')}
              </label>
              {vase && (
                <p className="dlg-hint">
                  {i18n.t("Vase mode is on, so copies, infill, walls and supports don't apply.")}
                </p>
              )}
            </div>
            {(['strength', 'surface', 'support'] as const).map((name) => (
              <div key={name} className="sd-panel" hidden={tab !== name}>
                <p className="dlg-hint">{i18n.t('Blank or “From the preset” uses the quality preset.')}</p>
                {groups[name].map(field)}
                {name === 'surface' && (
                  <>
                    <label className="check">
                      <input
                        type="checkbox"
                        checked={vase}
                        disabled={!!extras.length}
                        onChange={(event) => setVase(event.target.checked)}
                      />{' '}
                      {i18n.t('Vase mode: one continuous spiral wall, open top')}
                    </label>
                    <p className="dlg-hint">
                      {extras.length
                        ? i18n.t('Vase mode prints one model at a time. Slice the other models separately.')
                        : i18n.t("Vase mode needs one solid part and one copy. It's off again next time.")}
                    </p>
                  </>
                )}
              </div>
            ))}
          </>
        )}
        {busy && (
          <p className="sd-status">
            {i18n.t('Slicing for')} {printer?.name}
            {i18n.t('. Large models can take a few minutes.')}
          </p>
        )}
        {error && (
          <p className="sd-status bad" role="alert">
            {error}
          </p>
        )}
        {result && (
          <div className="sd-status ok">
            <strong>{i18n.t('Sliced')}</strong>{' '}
            {[
              result.estimate,
              result.grams && `${Math.round(result.grams)} g`,
              i18n.t(result.plate ? '{{count}} objects' : '{{count}} copies', { count: result.copies || 1 }),
              result.colors && result.colors.length > 1 && i18n.t('{{count}} colors', { count: result.colors.length }),
            ]
              .filter(Boolean)
              .join(' · ')}
            <span className="lib-sub">
              {[
                result.bedTemp != null && i18n.t('Bed {{temp}}°C', { temp: result.bedTemp }),
                result.nozzleTemp && i18n.t('nozzle {{temp}}°C', { temp: result.nozzleTemp }),
                result.bedType,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <span className="lib-sub">{result.name}</span>
            {result.bedTemp != null && result.bedTemp < 45 && (
              <span className="err">
                {i18n.t('Heads up: the bed only heats to')} {result.bedTemp}
                {i18n.t('°C on this plate setting.')}
              </span>
            )}
            {may('print:start') && (
              <Button
                variant="primary"
                disabled={!canPrint || busy}
                onClick={async () => {
                  setBusy(true);
                  try {
                    await api(`/api/library/${encodeURIComponent(result.id)}/send`, 'POST', { printerId });
                    close();
                    setTimeout(() => window.PrinterFilesBridge.openPrint(printerId, result.name), 0);
                  } catch (err) {
                    setError((err as Error).message);
                    setBusy(false);
                  }
                }}
              >
                {i18n.t('Send & print…')}
              </Button>
            )}
          </div>
        )}
        <Modal.Actions>
          {!result && (Object.values(more).some(Boolean) || vase) && (
            <Button
              variant="ghost"
              className="grow-left"
              disabled={busy}
              onClick={() => {
                setMore({});
                setVase(false);
              }}
            >
              {i18n.t('Reset to preset')}
            </Button>
          )}
          <Button variant="ghost" disabled={busy} onClick={close}>
            {result ? i18n.t('Done') : i18n.t('Cancel')}
          </Button>
          {!result && (
            <Button
              variant="primary"
              disabled={busy || projectLoading || !profiles || !process || !filament || total > MAX_OBJECTS}
              onClick={() => void slice()}
            >
              {i18n.t('Slice')}
            </Button>
          )}
        </Modal.Actions>
      </Modal.Body>
    </Modal>
  );
}
export function SliceDialogHost() {
  const [request, setRequest] = useState<{ model: LibraryItem; preferredPrinter?: string } | null>(null);
  useEffect(() => {
    const open = (event: Event) =>
      setRequest((event as CustomEvent<{ model: LibraryItem; preferredPrinter?: string }>).detail);
    window.addEventListener('hub:slice', open);
    return () => window.removeEventListener('hub:slice', open);
  }, []);
  return (
    request && (
      <SliceDialog model={request.model} preferredPrinter={request.preferredPrinter} close={() => setRequest(null)} />
    )
  );
}

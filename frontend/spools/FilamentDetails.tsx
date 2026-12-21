import { useState } from 'react';
import { api } from '../api';
import i18n from '../i18n';
import { Button } from '../components/Button';
import { useInlineFields } from './useInlineFields';
import type { Filament } from './SpoolDialog';

export function FilamentDetails({ filament: f, saved }: { filament: Filament; saved: (filament: Filament) => void }) {
  const [pendingColor, setPendingColor] = useState<string>();
  const [savingColor, setSavingColor] = useState(false);
  const [colorError, setColorError] = useState('');
  const color = f.color_hex?.replace(/^#/, '').slice(0, 6);
  const swatch = pendingColor ?? (color && /^[a-f0-9]{6}$/i.test(color) ? '#' + color : '#000000');
  const original = {
    diameter: String(f.diameter ?? ''),
    density: String(f.density ?? ''),
    vendor_id: String(f.vendor?.id ?? ''),
    article_number: f.article_number ?? '',
    name: f.name ?? '',
    material: f.material ?? '',
  };
  const { editable, busy } = useInlineFields(
    original,
    async (key, value) => {
      const data =
        key === 'diameter' || key === 'density'
          ? Number(value)
          : key === 'vendor_id'
            ? Number(value) || null
            : value.trim() || null;
      saved(await api<Filament>('/api/spoolman/filaments/' + f.id, 'PATCH', { [key]: data }));
    },
    !!pendingColor
  );
  const number = (n?: number) => (n == null ? '—' : n.toLocaleString(i18n.language, { maximumFractionDigits: 4 }));
  return (
    <section className="filament-panel" id={'filament-' + f.id} aria-label={i18n.t('Filament details')}>
      <div className="filament-name">
        <div className="filament-swatch">
          <input
            type="color"
            value={swatch}
            aria-label={i18n.t('Color')}
            title={i18n.t('Color')}
            disabled={busy || savingColor}
            onChange={(e) => {
              setPendingColor(e.target.value);
              setColorError('');
            }}
          />
          {pendingColor && (
            <div className="swatch-actions">
              <p>{i18n.t('This color applies to all spools using this filament.')}</p>
              {colorError && <p role="alert">{colorError}</p>}
              <Button size="small" disabled={busy || savingColor} onClick={() => setPendingColor(undefined)}>
                {i18n.t('Cancel')}
              </Button>
              <Button
                size="small"
                variant="primary"
                disabled={busy || savingColor}
                onClick={async () => {
                  setSavingColor(true);
                  setColorError('');
                  try {
                    const filament = await api<Filament>('/api/spoolman/filaments/' + f.id, 'PATCH', {
                      color: pendingColor,
                    });
                    saved(filament);

                    setPendingColor(undefined);
                  } catch (e) {
                    setColorError((e as Error).message);
                  } finally {
                    setSavingColor(false);
                  }
                }}
              >
                {i18n.t('Save')}
              </Button>
            </div>
          )}
        </div>

        {editable('name', 'Name', f.name)}
      </div>
      <div className="finance-caption filament-measurements">
        {editable('diameter', 'Diameter (mm)', number(f.diameter) + ' mm', 'number')}
        <span aria-hidden>·</span>
        {editable('density', 'Density (g/cm³)', number(f.density) + ' g/cm³', 'number')}
      </div>
      <dl className="filament-properties">
        <div>
          <dt>{i18n.t('Material')}</dt>
          <dd>{editable('material', 'Material', f.material)}</dd>
        </div>
        <div>
          <dt>{i18n.t('Manufacturer')}</dt>
          <dd>{editable('vendor_id', 'Manufacturer', f.vendor?.name)}</dd>
        </div>
        <div>
          <dt>{i18n.t('Article number')}</dt>
          <dd>{editable('article_number', 'Article number', f.article_number)}</dd>
        </div>
        <div>
          <dt>{i18n.t('Default empty spool weight')}</dt>
          <dd>{f.vendor?.empty_spool_weight != null ? number(f.vendor.empty_spool_weight) + ' g' : '—'}</dd>
        </div>
        {f.vendor?.comment && (
          <div className="filament-wide">
            <dt>{i18n.t('Manufacturer notes')}</dt>
            <dd>{f.vendor.comment}</dd>
          </div>
        )}
      </dl>
      <p className="finance-caption">{i18n.t('This change applies to all spools using this filament.')}</p>
    </section>
  );
}

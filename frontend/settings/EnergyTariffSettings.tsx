import { useEffect, useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { Button } from '../components/Button';
import { parseDecimal } from '../requests/costText';

interface CostSettings {
  energyTariff: string | null;
}
const shown = (settings: CostSettings) => (settings.energyTariff ?? '').replace('.', ',');

export function EnergyTariffSettings() {
  const [value, setValue] = useState(''),
    [ready, setReady] = useState(false),
    [busy, setBusy] = useState(false),
    [saved, setSaved] = useState(false),
    [error, setError] = useState('');
  useEffect(() => {
    api<CostSettings>('/api/cost-settings')
      .then((settings) => {
        setValue(shown(settings));
        setReady(true);
      })
      .catch((err: Error) => setError(err.message));
  }, []);
  const tariff = parseDecimal(value);
  const invalid = !!value.trim() && tariff == null;
  return (
    <form
      className="panel form"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        setError('');
        try {
          setValue(shown(await api<CostSettings>('/api/cost-settings', 'PATCH', { energyTariff: tariff })));
          setSaved(true);
        } catch (err) {
          setError((err as Error).message);
        } finally {
          setBusy(false);
        }
      }}
    >
      <h3>{i18n.t('Energy tariff')}</h3>
      <p className="dlg-hint">
        {i18n.t('Suggested when approving a request with an energy estimate. Forecasts already approved don’t change.')}
      </p>
      <label>
        {i18n.t('Tariff, in R$ per kWh')}
        <input
          inputMode="decimal"
          autoComplete="off"
          value={value}
          disabled={!ready || busy}
          aria-invalid={invalid}
          onChange={(event) => {
            setValue(event.target.value);
            setSaved(false);
          }}
        />
      </label>
      <div className="row-actions">
        <Button type="submit" disabled={!ready || busy || invalid}>
          {i18n.t('Save')}
        </Button>
        {saved && <span role="status">{i18n.t('Saved')}</span>}
      </div>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </form>
  );
}

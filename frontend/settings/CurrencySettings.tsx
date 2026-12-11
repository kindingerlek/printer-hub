import { useState } from 'react';
import i18n from '../i18n';
import { api } from '../api';
import { setCurrency, useCurrency } from '../currency';
import type { Currency } from '../currency';

export function CurrencySettings() {
  const currency = useCurrency();
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  return (
    <section className="panel form">
      <h3>{i18n.t('Currency')}</h3>
      <p className="dlg-hint">
        {i18n.t('The currency changes how values are displayed. Existing amounts are not converted.')}
      </p>
      <label>
        {i18n.t('Display currency')}
        <select
          value={currency}
          disabled={busy}
          onChange={async (event) => {
            setBusy(true);
            setError('');
            try {
              const result = await api<{ currency: Currency }>('/api/display-settings', 'PATCH', {
                currency: event.target.value,
              });
              setCurrency(result.currency);
            } catch (err) {
              setError((err as Error).message);
            } finally {
              setBusy(false);
            }
          }}
        >
          <option value="BRL">BRL · Real brasileiro</option>
          <option value="USD">USD · US dollar</option>
          <option value="EUR">EUR · Euro</option>
          <option value="GBP">GBP · Pound sterling</option>
        </select>
      </label>
      {error && (
        <p className="err" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

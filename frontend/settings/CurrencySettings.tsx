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
          <option value="BRL">BRL · {i18n.t('Brazilian real')}</option>
          <option value="USD">USD · {i18n.t('US dollar')}</option>
          <option value="EUR">EUR · {i18n.t('Euro')}</option>
          <option value="GBP">GBP · {i18n.t('Pound sterling')}</option>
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

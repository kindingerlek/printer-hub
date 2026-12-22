import i18n from '../i18n';
import type { ForecastLine, Missing, Pricing } from '../../lib/cost-forecast';

// Forecasts are in BRL whatever the display currency is.
export const brl = (value: number, digits = 2) =>
  new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  }).format(value);
export const brlCents = (cents: number) => brl(cents / 100);

// "0,95", "1.234,50" and "0.95" as plain decimal text; null if it isn't a number.
export function parseDecimal(value: string): string | null {
  const text = value.trim();
  const plain = text.includes(',') ? text.replace(/\./g, '').replace(',', '.') : text;
  return /^\d{1,9}(\.\d{1,6})?$/.test(plain) ? plain : null;
}

export const missingText: Record<Missing, string> = {
  'no-roll': 'No roll picked',
  'no-price': 'This roll has no price',
  currency: 'The price in Spoolman isn’t in BRL',
  unavailable: 'Spoolman is unavailable, so the price is unknown',
  'no-weight': 'The file doesn’t say how much filament this color uses',
};
const sourceText = {
  spool: 'Price of the roll',
  catalog: 'Catalog price of the filament',
  manual: 'Price entered by hand',
};

// Where a line's value comes from: "10 g × R$ 90,00 per 1000 g · Price of the roll".
export function originOf(
  line: Pick<Pricing, 'price' | 'netGrams' | 'source' | 'missing'> & Pick<ForecastLine, 'grams'>
) {
  const grams = line.grams && `${Number(Number(line.grams).toFixed(2))} g`;
  const price =
    line.price != null &&
    (line.netGrams
      ? i18n.t('{{price}} per {{grams}} g', { price: brl(Number(line.price), 6), grams: Number(line.netGrams) })
      : brl(Number(line.price)));
  return [
    [grams, price].filter(Boolean).join(' × '),
    line.source && i18n.t(sourceText[line.source]),
    line.missing && i18n.t(missingText[line.missing]),
  ]
    .filter(Boolean)
    .join(' · ');
}

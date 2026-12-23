import i18n from './i18n';

export const formatNumber = (value: number | null | undefined, maximumFractionDigits = 3) =>
  value == null ? '—' : value.toLocaleString(i18n.language, { maximumFractionDigits });

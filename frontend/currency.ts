import { useEffect, useState } from 'react';
import { api } from './api';

export type Currency = 'BRL' | 'USD' | 'EUR' | 'GBP';
let current: Currency = 'BRL';
const listeners = new Set<(value: Currency) => void>();
export function setCurrency(value: Currency) {
  current = value;
  listeners.forEach((listener) => listener(value));
}
export function useCurrency() {
  const [currency, update] = useState<Currency>(current);
  useEffect(() => {
    listeners.add(update);
    let active = true;
    api<{ currency: Currency }>('/api/display-settings')
      .then((result) => {
        if (active) setCurrency(result.currency);
      })
      .catch(() => {});
    return () => {
      active = false;
      listeners.delete(update);
    };
  }, []);
  return currency;
}
export function formatMoney(cents: number) {
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: current,
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(cents / 100);
}

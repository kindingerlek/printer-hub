export type Missing = 'no-roll' | 'no-price' | 'currency' | 'unavailable' | 'no-weight';
export interface Pricing {
  price: string | null;
  netGrams: string | null;
  source: 'spool' | 'catalog' | 'manual' | null;
  missing: Missing | null;
  evidence?: { currency: string | null } | null;
}
export interface CostRoll {
  key: string;
  spoolmanId: number | null;
  rollId: string | null;
  name: string;
  detail: string;
  material: string | null;
  color: string | null;
  remaining: number | null;
  loaded: string[];
  pricing: Pricing;
}
export interface CostColor {
  index: number;
  material: string | null;
  color: string | null;
  grams: number | null;
}
export interface ForecastLine extends Pricing {
  colorIndex: number;
  material: string | null;
  color: string | null;
  grams: string | null;
  roll: { spoolmanId: number | null; rollId: string | null; name: string | null } | null;
  cents: number | null;
}
export interface ForecastEnergy {
  kwh: string | null;
  tariff: string | null;
  source: 'default' | 'manual';
  cents: number | null;
}
export interface Forecast {
  currency: 'BRL';
  status: 'complete' | 'pending';
  totalCents: number | null;
  knownCents: number;
  lines: ForecastLine[];
  energy: ForecastEnergy | null;
}
export function decimalText(value: unknown): string | null;
export function buildForecast(input: {
  colors: CostColor[];
  choices?: Record<number, { roll?: CostRoll | null; manualPrice?: string | null }>;
  energy?: { kwh: string; tariff: string; source: 'default' | 'manual' } | null;
}): Forecast;

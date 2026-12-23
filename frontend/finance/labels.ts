import i18n from '../i18n';

// The categories every hub starts with, saved in English (lib/shared-expenses.js).
// Those people create keep the name they typed.
export const BUILT_IN_CATEGORIES = [
  'Preventive maintenance',
  'Repairs',
  'Spare parts',
  'Upgrades',
  'Consumables',
  'Electricity',
  'Tools',
  'Shipping',
  'Outside services',
  'Other',
];
export const categoryName = (name: string) => (BUILT_IN_CATEGORIES.includes(name) ? i18n.t(name) : name);

type Described = { category?: string | null; label?: string | null; description: string; printed?: string | null };
// `printed` is the file of a closed print, whose description the hub writes itself.
export const expenseText = ({ category, label, description, printed }: Described) =>
  [category && categoryName(category), label, printed ? i18n.t('Print: {{file}}', { file: printed }) : description]
    .filter(Boolean)
    .join(' · ');

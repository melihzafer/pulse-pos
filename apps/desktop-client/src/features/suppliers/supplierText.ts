import type { TFunction } from 'i18next';

export const PAYMENT_TERMS = ['cash', 'net15', 'net30', 'net60'] as const;
export type Terms = (typeof PAYMENT_TERMS)[number];

/** Old rows write net_30, new ones net30 */
export const readTerms = (value: string | undefined): Terms | undefined =>
  PAYMENT_TERMS.find((term) => term === value?.toLowerCase().replace('_', ''));

export const termsText = (value: string | undefined, t: TFunction) => {
  const terms = readTerms(value);
  return terms ? t(`terms.${terms}`) : t('terms.unknown');
};

export const leadText = (days: number | string | undefined, t: TFunction) => {
  // An empty field used to be saved as ''
  if (days === undefined || days === null || days === '') return '–';
  return Number(days) === 0 ? t('suppliers.sameDay') : t('suppliers.days', { count: Number(days) });
};

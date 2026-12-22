import type { TFunction } from 'i18next';
import { salePayments, type LocalSale, type SaleItem } from '@pulse/core-logic';
import type { Tone } from '../../components/ui';
import type { SaleState } from '../reports/data';

export const STATE_TONE: Record<SaleState, Tone> = { completed: 'neutral', partly: 'warn', refunded: 'warn', void: 'bad' };

export const methodLabel = (sale: LocalSale, t: TFunction) =>
  [...new Set(salePayments(sale).map((p) => t(`method.${p.method}`)))].join(' + ');

export const itemsSummary = (items: SaleItem[]) =>
  items.map((i) => (i.quantity === 1 ? i.product_name_snapshot : `${i.product_name_snapshot} × ${i.quantity}`)).join(', ');

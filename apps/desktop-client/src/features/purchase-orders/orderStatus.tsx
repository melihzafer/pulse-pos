import { purchaseOrderState, type LocalPurchaseOrder, type PurchaseOrderState } from '@pulse/core-logic';
import { useTranslation } from 'react-i18next';
import { Badge, type Tone } from '../../components/ui';
import { toDateInput } from '../../lib/format';

/** What the list shows: the stored state, plus "partly received" once some goods are in */
export type DisplayState = PurchaseOrderState | 'partial';

export function displayState(status: string, receivedUnits: number): DisplayState {
  const state = purchaseOrderState(status);
  return (state === 'sent' || state === 'confirmed') && receivedUnits > 0 ? 'partial' : state;
}

export const isAwaiting = (state: DisplayState) => state === 'sent' || state === 'confirmed' || state === 'partial';

/** Still waiting, and the expected day has passed. Today is not late yet. */
export function isOverdue(po: LocalPurchaseOrder, state: DisplayState): boolean {
  if (!isAwaiting(state) || !po.expected_delivery_date) return false;
  return toDateInput(new Date(po.expected_delivery_date)) < toDateInput();
}

const TONE: Record<DisplayState, Tone> = {
  draft: 'neutral', sent: 'accent', confirmed: 'accent', partial: 'warn', received: 'good', cancelled: 'neutral', unknown: 'neutral',
};

export function StatusBadge({ state }: { state: DisplayState }) {
  const { t } = useTranslation('purchasing');
  return <Badge tone={TONE[state]}>{t(`status.${state}`)}</Badge>;
}

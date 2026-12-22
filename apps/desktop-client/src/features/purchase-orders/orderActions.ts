import type { TFunction } from 'i18next';
import { toast } from 'sonner';
import { PurchaseOrderService, logActivity, useAuthStore, type LocalPurchaseOrder } from '@pulse/core-logic';
import { confirm } from '../../components/ui';
import { formatNumber } from '../../lib/format';

/** Orders with a step under way, so a double click does not run it twice */
const running = new Set<string>();

/** Every order action needs suppliers.orders; without it no order is changed */
const canOrder = () => useAuthStore.getState().hasPermission('suppliers.orders');

/** Runs one step of an order's life, asks first where something is lost, and says what happened */
async function step(po: LocalPurchaseOrder, t: TFunction, action: 'update' | 'delete', done: string, run: () => Promise<void>): Promise<boolean> {
  if (!canOrder()) return false;
  if (running.has(po.id)) return false;
  running.add(po.id);
  try {
    await run();
  } catch (error) {
    console.error('Order was not changed:', error);
    toast.error(t('toast.changeFailed', { number: po.po_number }));
    return false;
  } finally {
    running.delete(po.id);
  }
  const message = t(done, { number: po.po_number });
  void logActivity(action, 'purchase_order', message, po.id);
  toast.success(message);
  return true;
}

export const orderActions = {
  place: (po: LocalPurchaseOrder, t: TFunction) =>
    step(po, t, 'update', 'toast.placed', () => PurchaseOrderService.updatePOStatus(po.id, 'sent')),

  confirmed: (po: LocalPurchaseOrder, t: TFunction) =>
    step(po, t, 'update', 'toast.confirmed', () => PurchaseOrderService.updatePOStatus(po.id, 'confirmed')),

  async remove(po: LocalPurchaseOrder, t: TFunction) {
    const yes = await confirm({ title: t('delete.title', { number: po.po_number }), message: t('delete.message'), confirmLabel: t('delete.action'), danger: true });
    return yes && step(po, t, 'delete', 'toast.deleted', () => PurchaseOrderService.deletePurchaseOrder(po.id));
  },

  async cancel(po: LocalPurchaseOrder, t: TFunction) {
    const yes = await confirm({ title: t('cancel.title', { number: po.po_number }), message: t('cancel.message'), confirmLabel: t('cancel.action'), danger: true });
    return yes && step(po, t, 'update', 'toast.cancelled', () => PurchaseOrderService.cancelPurchaseOrder(po.id));
  },

  async close(po: LocalPurchaseOrder, openUnits: number, t: TFunction) {
    const yes = await confirm({
      title: t('close.title', { number: po.po_number }),
      message: t('close.message', { count: openUnits, amount: formatNumber(openUnits, 3) }),
      confirmLabel: t('close.action'),
      danger: true,
    });
    return yes && step(po, t, 'update', 'toast.closed', () => PurchaseOrderService.closePurchaseOrder(po.id));
  },
};

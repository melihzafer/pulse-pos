import type { TFunction } from 'i18next';
import { toast } from 'sonner';
import { SupplierService, logActivity, type LocalProductSupplier, type LocalSupplier } from '@pulse/core-logic';
import { confirm } from '../../components/ui';

async function step(t: TFunction, supplier: LocalSupplier, action: 'update' | 'delete', message: string, run: () => Promise<void>) {
  try {
    await run();
  } catch (error) {
    console.error('Supplier was not changed:', error);
    toast.error(t('toast.saveFailed'));
    return false;
  }
  void logActivity(action, 'supplier', message, supplier.id);
  toast.success(message);
  return true;
}

/** Turning a supplier off only hides it from new orders, so it asks but is easy to undo */
export async function setSupplierActive(supplier: LocalSupplier, active: boolean, t: TFunction) {
  if (!active) {
    const yes = await confirm({
      title: t('suppliers.deactivateTitle', { name: supplier.name }),
      message: t('suppliers.deactivateMessage'),
      confirmLabel: t('suppliers.deactivate'),
    });
    if (!yes) return false;
  }
  return step(t, supplier, 'update', t(active ? 'toast.reactivated' : 'toast.deactivated', { name: supplier.name }), () =>
    active ? SupplierService.reactivateSupplier(supplier.id) : SupplierService.deactivateSupplier(supplier.id));
}

export async function removeSupplier(supplier: LocalSupplier, t: TFunction) {
  const yes = await confirm({
    title: t('suppliers.deleteTitle', { name: supplier.name }),
    message: t('suppliers.deleteMessage'),
    confirmLabel: t('suppliers.delete'),
    danger: true,
  });
  return yes && step(t, supplier, 'delete', t('toast.supplierDeleted', { name: supplier.name }), () => SupplierService.deleteSupplier(supplier.id));
}

export const unlinkProduct = (link: LocalProductSupplier, product: string, supplier: LocalSupplier, t: TFunction) =>
  step(t, supplier, 'update', t('toast.linkRemoved', { product, supplier: supplier.name }), () => SupplierService.unlinkProductFromSupplier(link.id));

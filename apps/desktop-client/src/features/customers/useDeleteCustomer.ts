import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { logActivity, useAuthStore } from '@pulse/core-logic';
import { confirm } from '../../components/ui';
import { money } from '../../lib/format';
import { deleteCustomer } from './data';

/** Asks, deletes and reports. Resolves to true when the customer is gone. */
export function useDeleteCustomer() {
  const { t } = useTranslation('customers');
  return async (id: string, name: string, credit: number): Promise<boolean> => {
    if (!useAuthStore.getState().hasPermission('customers.delete')) return false;
    const ok = await confirm({
      title: t('delete.title', { name }),
      message: credit > 0 ? t('delete.withCredit', { amount: money(credit) }) : t('delete.message'),
      confirmLabel: t('delete.confirm'),
      danger: true,
    });
    if (!ok) return false;
    try {
      const block = await deleteCustomer(id);
      if (block) {
        toast.error(block.reason === 'debt' ? t('delete.owes', { name, amount: money(block.amount) }) : t('delete.layaway', { name }));
        return false;
      }
      await logActivity('delete', 'customer', t('log.deleted', { name }), id);
      toast.success(t('delete.done', { name }));
      return true;
    } catch (error) {
      console.error('Customer was not deleted:', error);
      toast.error(t('error.save'));
      return false;
    }
  };
}

import { useEffect } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { DrawerService, LocationService, StockTransferService, logActivity, useCartStore, useSettingsStore, type Location } from '@pulse/core-logic';
import { confirm } from '../../components/ui';

/** The locations, the one this computer stands in, and moving it to another one */
export function useTill() {
  const { t } = useTranslation('settings');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const chosen = useSettingsStore((s) => s.locationId);
  const all = useLiveQuery(() => LocationService.listLocations(workspaceId), [workspaceId]);
  const active: Location[] = all?.filter((l) => l.is_active) ?? [];
  const till = active.find((l) => l.id === chosen) ?? active[0];
  const empty = all?.length === 0;

  // Installs that never sold anything have no location yet
  useEffect(() => {
    if (empty) void LocationService.getOrCreateDefaultLocation(workspaceId);
  }, [empty, workspaceId]);

  /** Asks first, because the stock numbers on screen may change with it. True when done. */
  const changeTill = async (locationId: string): Promise<boolean> => {
    const location = active.find((l) => l.id === locationId);
    if (!location || location.id === till?.id) return false;
    try {
      // An open shift and a filled cart belong to the shop they were started in
      if (useCartStore.getState().items.length > 0 || (await DrawerService.getOpenShift(workspaceId))) {
        toast.error(t('till.moveBlocked'));
        return false;
      }
      const separate = await StockTransferService.hasSeparateStock(workspaceId);
      const ok = await confirm({
        title: t('till.moveTitle', { name: location.name }),
        message: t(separate ? 'till.moveStock' : 'till.moveLabel', { name: location.name }),
        confirmLabel: t('till.moveConfirm'),
      });
      if (!ok) return false;
      await StockTransferService.switchShelf(workspaceId, location.id);
      useSettingsStore.getState().updateSettings({ locationId: location.id });
      await logActivity('settings_change', 'location', `This till is now at ${location.name}`, location.id);
      toast.success(t('till.moved', { name: location.name }));
      return true;
    } catch (error) {
      console.error('The till could not be moved:', error);
      toast.error(t('saveFailed'));
      return false;
    }
  };

  return { all, active, till, changeTill, workspaceId };
}

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MapPin, Plus } from 'lucide-react';
import { LocationService, useSettingsStore, type LocationFigures } from '@pulse/core-logic';
import { Button, Card } from '../../components/ui';
import { useBusiness } from '../../hooks/useBusiness';
import { toDateInput } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { resolvePeriod, type Period } from '../reports/period';
import { useLoaded } from '../reports/shared';

/** The chosen period and the figures of every location in it */
export function useLocationFigures() {
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const storedRate = useSettingsStore((s) => s.taxRate);
  const taxRate = useBusiness().default_tax_rate ?? storedRate;
  const [period, setPeriod] = useState<Period>({ key: '30d', fromDate: toDateInput(), toDate: toDateInput() });
  const range = resolvePeriod(period);
  const { data, failed, retry } = useLoaded(
    () => LocationService.getFigures(workspaceId, range.from, range.to, taxRate),
    [workspaceId, taxRate, range.from.getTime(), range.to.getTime()],
  );
  // A deactivated location stays in the report for as long as it has something to show
  const figures: LocationFigures[] | undefined = data?.filter((f) => f.location.is_active || f.salesCount > 0 || f.refunds > 0);
  const activeCount = data?.filter((f) => f.location.is_active).length;
  return { period, setPeriod, range, figures, activeCount, failed, retry, workspaceId };
}

export const OneLocationNotice: React.FC<{ onNavigate: ScreenProps['onNavigate']; canManage: boolean }> = ({ onNavigate, canManage }) => {
  const { t } = useTranslation('settings');
  return (
    <Card className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <MapPin size={20} className="shrink-0 text-ink-faint" aria-hidden />
      <p className="min-w-0 flex-1 text-sm text-ink">{t('report.oneLocation')}</p>
      {canManage && <Button icon={Plus} onClick={() => onNavigate('locations')}>{t('locations.add')}</Button>}
    </Card>
  );
};

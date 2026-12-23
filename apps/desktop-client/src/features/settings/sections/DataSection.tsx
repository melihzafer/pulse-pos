import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { Download } from 'lucide-react';
import { toast } from 'sonner';
import { db, isSupabaseConfigured, logActivity } from '@pulse/core-logic';
import { Badge, Button, Panel, SkeletonRows } from '../../../components/ui';
import { formatNumber } from '../../../lib/format';
import { saveBackupFile } from '../backup';

const COUNTED = ['products', 'sales', 'returns', 'customers', 'suppliers', 'purchase_orders', 'stock_movements', 'users'] as const;

export const DataSection: React.FC = () => {
  const { t } = useTranslation(['settings', 'receipts']);
  const [busy, setBusy] = useState(false);
  const counts = useLiveQuery(async () => Promise.all(
    COUNTED.map(async (name) => ({ name, count: await db.table(name).filter((row) => !row._deleted).count() })),
  ), []);

  const backup = async () => {
    setBusy(true);
    try {
      const file = await saveBackupFile(t('receipts:designer.defaultName'));
      if (!file) return; // cancelled: nothing was saved
      await logActivity('create', 'backup', `Made a backup file ${file}`);
      toast.success(t('data.ready', { file }));
    } catch (error) {
      console.error('Backup failed:', error);
      toast.error(t('data.failed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Panel title={t('data.backupTitle')}>
        <p className="text-sm text-ink-muted">{t('data.backupHint')}</p>
        <Button className="mt-3" variant="primary" icon={Download} loading={busy} onClick={backup}>{t('data.backup')}</Button>
      </Panel>
      <Panel title={t('data.records')} flush>
        {counts ? (
          <dl className="divide-y divide-line text-sm">
            {counts.map(({ name, count }) => (
              <div key={name} className="flex justify-between gap-4 px-4 py-2.5">
                <dt className="text-ink-muted">{t(`data.table.${name}`)}</dt>
                <dd className="tabular-nums text-ink">{formatNumber(count)}</dd>
              </div>
            ))}
          </dl>
        ) : <SkeletonRows />}
      </Panel>
      <Panel
        title={t('data.syncTitle')}
        actions={<Badge tone={isSupabaseConfigured ? 'good' : 'neutral'}>{t(isSupabaseConfigured ? 'data.syncOn' : 'data.syncOff')}</Badge>}
      >
        <p className="text-sm text-ink-muted">{t(isSupabaseConfigured ? 'data.syncOnHint' : 'data.syncOffHint')}</p>
      </Panel>
    </>
  );
};

import { useTranslation } from 'react-i18next';
import type { StockCount } from '@pulse/core-logic';
import { Badge, DataTable, type Column } from '../../../components/ui';
import { formatDateTime, money } from '../../../lib/format';
import { differenceClass, signed, useStaffNames } from './shared';

export const CountHistory: React.FC<{ counts: StockCount[]; onOpen: (count: StockCount) => void; empty: React.ReactNode }> = ({ counts, onOpen, empty }) => {
  const { t } = useTranslation('stock');
  const names = useStaffNames();
  const applied = (c: StockCount) => c.status === 'completed';
  const columns: Column<StockCount>[] = [
    {
      key: 'date',
      header: t('col.date'),
      sortValue: (c) => c.started_at,
      cell: (c) => (
        <div>
          <span className="block font-medium">{formatDateTime(c.started_at)}</span>
          {c.name && <span className="block text-ink-faint">{c.name}</span>}
        </div>
      ),
    },
    { key: 'person', header: t('col.person'), cell: (c) => names.get(c.completed_by ?? c.started_by) ?? '–' },
    { key: 'status', header: t('col.status'), cell: (c) => <Badge tone={applied(c) ? 'good' : 'neutral'}>{t(applied(c) ? 'status.completed' : 'status.cancelled')}</Badge> },
    { key: 'counted', header: t('col.counted'), align: 'right', cell: (c) => `${c.counted_products} / ${c.total_products}` },
    { key: 'differences', header: t('col.differences'), align: 'right', cell: (c) => (applied(c) ? c.difference_products ?? '–' : '–') },
    {
      key: 'value',
      header: t('col.value'),
      align: 'right',
      sortValue: (c) => (applied(c) ? c.total_variance_value : undefined),
      cell: (c) => (applied(c) ? <span className={differenceClass(c.total_variance_value)}>{signed(c.total_variance_value, money)}</span> : '–'),
    },
  ];
  return <DataTable columns={columns} rows={counts} rowKey={(c) => c.id} onRowClick={onOpen} empty={empty} pageSize={20} />;
};

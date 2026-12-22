import React from 'react';
import { useTranslation } from 'react-i18next';
import { PackageCheck } from 'lucide-react';
import { db, useAuthStore, type Product } from '@pulse/core-logic';
import { Badge, DataTable, EmptyState, Panel, type Column } from '../../../components/ui';
import { formatNumber } from '../../../lib/format';
import type { ScreenProps } from '../../../lib/navigation';
import { LoadError, useLoaded } from '../../reports/shared';

type Level = 'out' | 'critical' | 'low';
const stock = (p: Product) => p.stock_quantity ?? 0;
const minimum = (p: Product) => p.min_stock_level ?? 0;
const level = (p: Product): Level => (stock(p) <= 0 ? 'out' : stock(p) <= minimum(p) * 0.5 ? 'critical' : 'low');

export const LowStockAlerts: React.FC<{ onNavigate?: ScreenProps['onNavigate'] }> = ({ onNavigate }) => {
  const { t } = useTranslation('reports');
  const canOpen = useAuthStore((s) => s.hasPermission('inventory.view'));
  const { data, failed, retry } = useLoaded(
    async () => (await db.products.filter((p) => !p._deleted && stock(p) <= minimum(p)).toArray()),
    [],
  );
  if (failed) return <LoadError onRetry={retry} />;

  const columns: Column<Product>[] = [
    { key: 'name', header: t('products.product'), cell: (p) => p.name, sortValue: (p) => p.name },
    { key: 'stock', header: t('stock.inStock'), align: 'right', cell: (p) => formatNumber(stock(p), 3), sortValue: stock },
    { key: 'minimum', header: t('stock.minimum'), align: 'right', cell: (p) => formatNumber(minimum(p), 3), sortValue: minimum },
    {
      key: 'level', header: t('stock.level'), sortValue: (p) => ['out', 'critical', 'low'].indexOf(level(p)),
      cell: (p) => <Badge tone={level(p) === 'low' ? 'warn' : 'bad'}>{t(`stock.${level(p)}`)}</Badge>,
    },
  ];
  const count = (wanted: Level) => (data ?? []).filter((p) => level(p) === wanted).length;

  return (
    <Panel
      title={t('stock.title')}
      description={data?.length ? t('stock.counts', { out: count('out'), critical: count('critical'), low: count('low') }) : t('stock.description')}
      flush
    >
      <DataTable
        columns={columns}
        rows={data ?? []}
        loading={!data}
        rowKey={(p) => p.id}
        onRowClick={onNavigate && canOpen ? (p) => onNavigate('inventory', { id: p.id }) : undefined}
        initialSort={{ key: 'stock' }}
        caption={t('stock.title')}
        empty={<EmptyState icon={PackageCheck} title={t('stock.empty')} hint={t('stock.emptyHint')} />}
      />
    </Panel>
  );
};

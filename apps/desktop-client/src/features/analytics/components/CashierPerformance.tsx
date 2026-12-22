import React from 'react';
import { useTranslation } from 'react-i18next';
import { DataTable, Panel, type Column } from '../../../components/ui';
import { formatNumber, money } from '../../../lib/format';
import { sellerRows, type PeriodData, type SellerRow } from '../../reports/data';
import { useStaffNames } from '../../reports/shared';

export const CashierPerformance: React.FC<{ data: PeriodData }> = ({ data }) => {
  const { t } = useTranslation('reports');
  const names = useStaffNames();
  const name = (row: SellerRow) => names.get(row.id) ?? t('team.unknown');

  const columns: Column<SellerRow>[] = [
    { key: 'name', header: t('team.seller'), cell: name, sortValue: name },
    { key: 'count', header: t('analytics.transactions'), align: 'right', cell: (r) => formatNumber(r.count), sortValue: (r) => r.count },
    { key: 'revenue', header: t('analytics.netSales'), align: 'right', cell: (r) => money(r.revenue), sortValue: (r) => r.revenue },
    { key: 'average', header: t('analytics.averageSale'), align: 'right', cell: (r) => money(r.average), sortValue: (r) => r.average },
    { key: 'items', header: t('team.itemsPerSale'), align: 'right', cell: (r) => formatNumber(r.itemsPerSale, 1), sortValue: (r) => r.itemsPerSale },
  ];

  return (
    <Panel title={t('team.title')} description={t('team.description')} flush>
      <DataTable columns={columns} rows={sellerRows(data)} rowKey={(r) => r.id || 'unknown'} empty={null} initialSort={{ key: 'revenue', desc: true }} caption={t('team.title')} />
    </Panel>
  );
};

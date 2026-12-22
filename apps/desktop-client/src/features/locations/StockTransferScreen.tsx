import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLiveQuery } from 'dexie-react-hooks';
import { ArrowLeftRight, Plus } from 'lucide-react';
import { StockTransferService, useAuthStore, type StockTransferStatus, type TransferWithItems } from '@pulse/core-logic';
import { Button, DataTable, EmptyState, Page, Panel, SearchInput, Segmented, type Column } from '../../components/ui';
import { formatDate, formatNumber } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { StatusBadge } from './StatusBadge';
import { NewTransferDialog } from './NewTransferDialog';
import { TransferDialog } from './TransferDialog';
import { useTill } from './till';

type Filter = 'all' | 'waiting' | 'shipped' | 'done';
const FILTERS: Record<Filter, StockTransferStatus[]> = {
  all: ['requested', 'approved', 'shipped', 'received', 'cancelled'],
  waiting: ['requested', 'approved'],
  shipped: ['shipped'],
  done: ['received', 'cancelled'],
};
export const StockTransferScreen: React.FC<ScreenProps> = ({ onNavigate }) => {
  const { t } = useTranslation('settings');
  const canTransfer = useAuthStore((s) => s.hasPermission('locations.transfer'));
  const canManage = useAuthStore((s) => s.hasPermission('locations.manage'));
  const { all, active, till, workspaceId } = useTill();
  const transfers = useLiveQuery(() => StockTransferService.getTransfers(workspaceId), [workspaceId]);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');
  const [creating, setCreating] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  const names = new Map(all?.map((l) => [l.id, l.name]));
  const nameOf = (id: string) => names.get(id) ?? t('transfers.unknownLocation');
  const needle = search.trim().toLocaleLowerCase();
  const matching = (transfers ?? []).filter((tr) => !needle
    || [tr.transfer_number, nameOf(tr.from_location_id), nameOf(tr.to_location_id), ...tr.items.map((i) => i.product_name)]
      .some((text) => text.toLocaleLowerCase().includes(needle)));
  const rows = matching.filter((tr) => FILTERS[filter].includes(tr.status));
  const open = transfers?.find((tr) => tr.id === openId);
  const single = all !== undefined && active.length < 2;

  const units = (tr: TransferWithItems) => tr.items.reduce((sum, i) => sum + i.quantity_requested, 0);
  const columns: Column<TransferWithItems>[] = [
    { key: 'number', header: t('transfers.number'), sortValue: (r) => r.transfer_number, cell: (r) => <span className="whitespace-nowrap font-medium">{r.transfer_number}</span> },
    { key: 'from', header: t('transfers.from'), sortValue: (r) => nameOf(r.from_location_id), cell: (r) => nameOf(r.from_location_id) },
    { key: 'to', header: t('transfers.to'), sortValue: (r) => nameOf(r.to_location_id), cell: (r) => nameOf(r.to_location_id) },
    { key: 'products', header: t('transfers.products'), align: 'right', sortValue: (r) => r.items.length, cell: (r) => formatNumber(r.items.length) },
    { key: 'units', header: t('transfers.units'), align: 'right', sortValue: units, cell: (r) => formatNumber(units(r), 3) },
    { key: 'date', header: t('transfers.date'), sortValue: (r) => r.requested_date, cell: (r) => <span className="whitespace-nowrap">{formatDate(r.requested_date)}</span> },
    { key: 'status', header: t('transfers.statusLabel'), cell: (r) => <StatusBadge status={r.status} /> },
  ];

  const create = canTransfer && !single && (
    <Button variant="primary" icon={Plus} onClick={() => setCreating(true)}>{t('transfers.new')}</Button>
  );

  return (
    <Page
      title={t('transfers.title')}
      actions={create}
      toolbar={transfers && transfers.length > 0 ? (
        <>
          <Segmented
            label={t('transfers.statusLabel')}
            value={filter}
            onChange={setFilter}
            options={(Object.keys(FILTERS) as Filter[]).map((value) => ({
              value, label: t(`transfers.filter.${value}`), count: matching.filter((tr) => FILTERS[value].includes(tr.status)).length,
            }))}
          />
          <SearchInput className="w-72" value={search} onChange={setSearch} placeholder={t('transfers.search')} />
        </>
      ) : undefined}
    >
      <Panel title={t('transfers.list')} flush>
        <DataTable
          columns={columns}
          rows={rows}
          rowKey={(r) => r.id}
          loading={!transfers || !all}
          caption={t('transfers.title')}
          onRowClick={(r) => setOpenId(r.id)}
          empty={transfers?.length ? (
            <EmptyState title={t('transfers.noMatch')} action={<Button onClick={() => { setFilter('all'); setSearch(''); }}>{t('transfers.clear')}</Button>} />
          ) : single ? (
            <EmptyState
              icon={ArrowLeftRight}
              title={t('transfers.needTwo')}
              hint={t('transfers.needTwoHint')}
              action={canManage ? <Button icon={Plus} onClick={() => onNavigate('locations')}>{t('locations.add')}</Button> : undefined}
            />
          ) : (
            <EmptyState icon={ArrowLeftRight} title={t('transfers.empty')} hint={t('transfers.emptyHint')} action={create || undefined} />
          )}
        />
      </Panel>
      {creating && till && (
        <NewTransferDialog locations={active} tillId={till.id} workspaceId={workspaceId} onClose={() => setCreating(false)} />
      )}
      {open && <TransferDialog key={open.id} transfer={open} nameOf={nameOf} canTransfer={canTransfer} onClose={() => setOpenId(null)} />}
    </Page>
  );
};

import { useState } from 'react';
import { FilePlus2, Pencil, Plus, Truck } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { SupplierService, useSettingsStore, type LocalSupplier } from '@pulse/core-logic';
import { Badge, Button, Card, DataTable, EmptyState, IconButton, Page, SearchInput, Segmented, type Column } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { SupplierDetailModal } from './SupplierDetailModal';
import { SupplierFormModal } from './SupplierFormModal';
import { leadText, termsText } from './supplierText';

type Filter = 'active' | 'inactive' | 'all';
type Row = LocalSupplier & { openOrders: number; spent: number };
type Dialog = { kind: 'detail' | 'edit'; id: string } | { kind: 'new' } | null;

const inFilter = (supplier: LocalSupplier, filter: Filter) =>
  filter === 'all' || supplier.is_active === (filter === 'active');

export function SupplierManagementScreen({ onNavigate, params }: ScreenProps) {
  const { t } = useTranslation('purchasing');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canManage = usePermission('suppliers.manage');
  const canOrder = usePermission('suppliers.orders');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('active');
  const [dialog, setDialog] = useState<Dialog>(params?.id ? { kind: 'detail', id: params.id } : null);

  const rows = useLiveQuery(async (): Promise<Row[]> => {
    const suppliers = await SupplierService.getSuppliers(workspaceId);
    return Promise.all(suppliers.map(async (s) => {
      const stats = await SupplierService.getSupplierStats(s.id);
      return { ...s, openOrders: stats.openOrders, spent: stats.totalSpend };
    }));
  }, [workspaceId]);

  const all = rows ?? [];
  const term = query.trim().toLocaleLowerCase();
  const visible = all.filter((s) =>
    inFilter(s, filter) &&
    (!term || [s.name, s.contact_person, s.email, s.phone].some((v) => v?.toLocaleLowerCase().includes(term))));
  const selected = dialog && 'id' in dialog ? all.find((s) => s.id === dialog.id) : undefined;
  const newOrder = (supplier: LocalSupplier) => onNavigate('purchase-orders', { new: '1', supplier: supplier.id });

  const columns: Column<Row>[] = [
    {
      key: 'name', header: t('suppliers.columns.name'), sortValue: (s) => s.name,
      cell: (s) => (
        <span className="inline-flex flex-wrap items-center gap-2 font-medium">
          {s.name}
          {!s.is_active && <Badge>{t('suppliers.inactive')}</Badge>}
        </span>
      ),
    },
    {
      key: 'contact', header: t('suppliers.columns.contact'), sortValue: (s) => s.contact_person,
      cell: (s) => (
        <>
          <span className="block">{s.contact_person || '–'}</span>
          {s.phone && <span className="block whitespace-nowrap tabular-nums text-ink-muted">{s.phone}</span>}
        </>
      ),
    },
    // Both are in the detail dialog too; narrow windows need the room for spend and the buttons
    { key: 'terms', header: t('suppliers.columns.terms'), className: 'hidden xl:table-cell', sortValue: (s) => termsText(s.payment_terms, t), cell: (s) => termsText(s.payment_terms, t) },
    { key: 'lead', header: t('suppliers.columns.lead'), align: 'right', className: 'hidden xl:table-cell', sortValue: (s) => s.lead_time_days, cell: (s) => leadText(s.lead_time_days, t) },
    { key: 'open', header: t('suppliers.columns.openOrders'), align: 'right', sortValue: (s) => s.openOrders, cell: (s) => s.openOrders },
    { key: 'spent', header: t('suppliers.columns.spent'), align: 'right', sortValue: (s) => s.spent, cell: (s) => money(s.spent) },
  ];

  const addButton = canManage && (
    <Button variant="primary" icon={Plus} onClick={() => setDialog({ kind: 'new' })}>{t('suppliers.add')}</Button>
  );

  const empty = () => {
    if (all.length === 0) {
      return <EmptyState icon={Truck} title={t('suppliers.emptyTitle')} hint={t('suppliers.emptyHint')} action={addButton || undefined} />;
    }
    return (
      <EmptyState
        title={t('suppliers.noMatch')}
        action={<Button onClick={() => { setQuery(''); setFilter('all'); }}>{t('list.clearFilters')}</Button>}
      />
    );
  };

  return (
    <Page
      title={t('suppliers.title')}
      actions={addButton}
      toolbar={
        <>
          <SearchInput className="w-72" value={query} onChange={setQuery} placeholder={t('suppliers.search')} />
          <Segmented<Filter>
            label={t('columns.status')}
            value={filter}
            onChange={setFilter}
            options={(['active', 'inactive', 'all'] as const).map((value) => ({
              value, label: t(`suppliers.filter.${value}`), count: all.filter((s) => inFilter(s, value)).length,
            }))}
          />
        </>
      }
    >
      <Card padding="none">
        <DataTable
          columns={columns}
          rows={visible}
          rowKey={(s) => s.id}
          loading={!rows}
          initialSort={{ key: 'name' }}
          onRowClick={(s) => setDialog({ kind: 'detail', id: s.id })}
          actions={canManage || canOrder ? (s) => (
            <>
              {canOrder && (
                <IconButton icon={FilePlus2} label={t('suppliers.newOrderFor', { name: s.name })} disabled={!s.is_active} onClick={() => newOrder(s)} />
              )}
              {canManage && (
                <IconButton icon={Pencil} label={t('suppliers.editNamed', { name: s.name })} onClick={() => setDialog({ kind: 'edit', id: s.id })} />
              )}
            </>
          ) : undefined}
          empty={empty()}
        />
      </Card>

      {dialog?.kind === 'new' && (
        <SupplierFormModal onClose={() => setDialog(null)} onSaved={(id) => setDialog({ kind: 'detail', id })} />
      )}
      {dialog?.kind === 'edit' && selected && (
        <SupplierFormModal supplier={selected} onClose={() => setDialog(null)} onSaved={(id) => setDialog({ kind: 'detail', id })} />
      )}
      {dialog?.kind === 'detail' && selected && (
        <SupplierDetailModal
          supplier={selected}
          onClose={() => setDialog(null)}
          onEdit={() => setDialog({ kind: 'edit', id: selected.id })}
          onNewOrder={() => newOrder(selected)}
          onOpenOrder={(id) => onNavigate('purchase-orders', { id })}
        />
      )}
    </Page>
  );
}

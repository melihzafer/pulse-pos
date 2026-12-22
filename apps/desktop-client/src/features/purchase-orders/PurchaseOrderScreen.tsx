import { useState } from 'react';
import { FileText, PackageCheck, Plus, Send, Trash2 } from 'lucide-react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import {
  PurchaseOrderService, SupplierService, db, orderProgress, useSettingsStore, type LocalPurchaseOrder,
} from '@pulse/core-logic';
import { Badge, Button, Card, DataTable, EmptyState, IconButton, Page, SearchInput, Segmented, type Column } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { formatDate, formatNumber, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { CreatePurchaseOrderModal } from './CreatePurchaseOrderModal';
import { orderActions } from './orderActions';
import { displayState, isAwaiting, isOverdue, StatusBadge, type DisplayState } from './orderStatus';
import { PurchaseOrderDetailModal } from './PurchaseOrderDetailModal';
import { ReceivePurchaseOrderModal } from './ReceivePurchaseOrderModal';

type Filter = 'all' | 'draft' | 'open' | 'received' | 'cancelled';

interface Row {
  po: LocalPurchaseOrder;
  supplierName: string;
  state: DisplayState;
  ordered: number;
  received: number;
  overdue: boolean;
}

/** The dialog on top of the list. One at a time, so Escape always means "back". */
type Dialog =
  | { kind: 'new'; supplierId?: string }
  | { kind: 'detail' | 'edit' | 'receive'; id: string }
  | null;

const inFilter = (row: Row, filter: Filter) =>
  filter === 'all' || (filter === 'open' ? isAwaiting(row.state) : row.state === filter);

const initialDialog = (params: ScreenProps['params'], canOrder: boolean): Dialog => {
  if (params?.id) return { kind: 'detail', id: params.id };
  return params?.new && canOrder ? { kind: 'new', supplierId: params.supplier } : null;
};

export function PurchaseOrderScreen({ onNavigate, params }: ScreenProps) {
  const { t } = useTranslation('purchasing');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canOrder = usePermission('suppliers.orders');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [overdueOnly, setOverdueOnly] = useState(false);
  const [dialog, setDialog] = useState<Dialog>(() => initialDialog(params, canOrder));

  const rows = useLiveQuery(async (): Promise<Row[]> => {
    const [orders, suppliers] = await Promise.all([
      PurchaseOrderService.getPurchaseOrders(workspaceId),
      SupplierService.getSuppliers(workspaceId),
    ]);
    const names = new Map(suppliers.map((s) => [s.id, s.name]));
    const items = await db.purchase_order_items.where('po_id').anyOf(orders.map((o) => o.id)).filter((i) => !i._deleted).toArray();
    return orders.map((po) => {
      const progress = orderProgress(items.filter((i) => i.po_id === po.id));
      const state = displayState(po.status, progress.received);
      return {
        po, state,
        supplierName: names.get(po.supplier_id) ?? t('list.unknownSupplier'),
        ordered: progress.ordered,
        received: progress.received,
        overdue: isOverdue(po, state),
      };
    });
  }, [workspaceId, t]);

  // The form for a draft needs the stored order and its lines
  const editId = dialog?.kind === 'edit' || dialog?.kind === 'receive' ? dialog.id : undefined;
  const opened = useLiveQuery(
    async () => (editId ? (await PurchaseOrderService.getPurchaseOrderById(editId)) ?? undefined : undefined),
    [editId]
  );

  const all = rows ?? [];
  const overdueCount = all.filter((r) => r.overdue).length;
  const term = query.trim().toLocaleLowerCase();
  const searched = all.filter((r) => !term || `${r.po.po_number} ${r.supplierName}`.toLocaleLowerCase().includes(term));
  const showOverdue = overdueOnly && overdueCount > 0;
  const visible = searched.filter((r) => (showOverdue ? r.overdue : inFilter(r, filter)));
  const filtered = Boolean(term) || filter !== 'all' || showOverdue;

  const clearFilters = () => { setQuery(''); setFilter('all'); setOverdueOnly(false); };
  const open = (id: string) => setDialog({ kind: 'detail', id });

  const columns: Column<Row>[] = [
    { key: 'number', header: t('columns.number'), sortValue: (r) => r.po.po_number, cell: (r) => <span className="whitespace-nowrap font-medium">{r.po.po_number}</span> },
    { key: 'supplier', header: t('columns.supplier'), sortValue: (r) => r.supplierName, cell: (r) => <span className="whitespace-nowrap">{r.supplierName}</span> },
    { key: 'status', header: t('columns.status'), sortValue: (r) => t(`status.${r.state}`), cell: (r) => <StatusBadge state={r.state} /> },
    { key: 'ordered', header: t('columns.ordered'), sortValue: (r) => r.po.order_date, cell: (r) => <span className="whitespace-nowrap">{formatDate(r.po.order_date)}</span> },
    {
      key: 'expected', header: t('columns.expected'), sortValue: (r) => r.po.expected_delivery_date,
      cell: (r) => (
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className="whitespace-nowrap">{formatDate(r.po.expected_delivery_date)}</span>
          {r.overdue && <Badge tone="bad">{t('list.overdue')}</Badge>}
        </span>
      ),
    },
    {
      key: 'received', header: t('columns.received'), align: 'right',
      cell: (r) => (r.received > 0 ? t('list.progress', { received: formatNumber(r.received, 3), ordered: formatNumber(r.ordered, 3) }) : '–'),
    },
    { key: 'total', header: t('columns.total'), align: 'right', sortValue: (r) => r.po.total, cell: (r) => money(r.po.total) },
  ];

  const newButton = canOrder && (
    <Button variant="primary" icon={Plus} onClick={() => setDialog({ kind: 'new' })}>{t('list.new')}</Button>
  );

  const segments: Array<{ value: Filter; label: string; count: number }> = (['all', 'draft', 'open', 'received', 'cancelled'] as const)
    .map((value) => ({ value, label: t(`filter.${value}`), count: searched.filter((r) => inFilter(r, value)).length }));

  return (
    <Page
      title={t('list.title')}
      actions={newButton}
      toolbar={
        <>
          <SearchInput className="w-64" value={query} onChange={setQuery} placeholder={t('list.search')} />
          <Segmented<Filter>
            label={t('columns.status')}
            value={showOverdue ? ('' as Filter) : filter}
            options={segments}
            onChange={(value) => { setFilter(value); setOverdueOnly(false); }}
          />
          {overdueCount > 0 && (
            <Button variant={showOverdue ? 'danger-ghost' : 'secondary'} className={showOverdue ? 'bg-bad-soft' : undefined} aria-pressed={showOverdue} onClick={() => setOverdueOnly((v) => !v)}>
              <span className="text-bad">{t('list.overdueCount', { count: overdueCount })}</span>
            </Button>
          )}
        </>
      }
    >
      <Card padding="none">
        <DataTable
          columns={columns}
          rows={visible}
          rowKey={(r) => r.po.id}
          loading={!rows}
          onRowClick={(r) => open(r.po.id)}
          actions={canOrder ? (r) => (
            <div className="flex min-w-[4.25rem] justify-end gap-0.5">
              {r.state === 'draft' && (
                <>
                  <IconButton icon={Send} label={t('list.placeNamed', { number: r.po.po_number })} onClick={() => void orderActions.place(r.po, t)} />
                  <IconButton icon={Trash2} tone="danger" label={t('list.deleteNamed', { number: r.po.po_number })} onClick={() => void orderActions.remove(r.po, t)} />
                </>
              )}
              {isAwaiting(r.state) && (
                <IconButton icon={PackageCheck} label={t('list.receiveNamed', { number: r.po.po_number })} onClick={() => setDialog({ kind: 'receive', id: r.po.id })} />
              )}
            </div>
          ) : undefined}
          empty={filtered ? (
            <EmptyState title={t('list.noMatch')} action={<Button onClick={clearFilters}>{t('list.clearFilters')}</Button>} />
          ) : (
            <EmptyState icon={FileText} title={t('list.emptyTitle')} hint={t('list.emptyHint')} action={newButton || undefined} />
          )}
        />
      </Card>

      {dialog?.kind === 'new' && (
        <CreatePurchaseOrderModal supplierId={dialog.supplierId} onClose={() => setDialog(null)} onSuccess={open} />
      )}
      {dialog?.kind === 'edit' && opened && opened.po.id === dialog.id && (
        <CreatePurchaseOrderModal draft={opened} onClose={() => open(dialog.id)} onSuccess={open} />
      )}
      {dialog?.kind === 'receive' && opened && opened.po.id === dialog.id && (
        <ReceivePurchaseOrderModal purchaseOrder={opened.po} onClose={() => open(dialog.id)} onSuccess={() => open(dialog.id)} />
      )}
      {dialog?.kind === 'detail' && (
        <PurchaseOrderDetailModal
          orderId={dialog.id}
          onClose={() => setDialog(null)}
          onEdit={() => setDialog({ kind: 'edit', id: dialog.id })}
          onReceive={() => setDialog({ kind: 'receive', id: dialog.id })}
          onOpenSupplier={(id) => onNavigate('suppliers', { id })}
        />
      )}
    </Page>
  );
}

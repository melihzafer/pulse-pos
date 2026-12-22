import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { differenceInCalendarDays } from 'date-fns';
import { Clock, Banknote, Plus, SearchX } from 'lucide-react';
import { db, LayawayService, roundMoney, sumMoney, useSettingsStore, type LayawayOrder, type LayawayOrderStatus, type LocalCustomer } from '@pulse/core-logic';
import { Badge, Button, DataTable, EmptyState, IconButton, Page, SearchInput, Segmented, StatStrip, type Column, type Tone } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { formatNumber, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { matchesCustomer } from '../customers/data';
import { LoadError, useLoaded } from '../reports/shared';
import { CreateLayawayModal } from './CreateLayawayModal';
import { RecordPaymentModal } from './RecordPaymentModal';
import { ViewLayawayModal } from './ViewLayawayModal';

type Row = LayawayOrder & { customer?: LocalCustomer; items: string };
type Filter = LayawayOrderStatus | 'all';

const TONE: Record<LayawayOrderStatus, Tone> = { active: 'accent', completed: 'good', cancelled: 'neutral' };

async function loadOrders(workspaceId: string): Promise<Row[]> {
  const orders = await LayawayService.getLayawayOrders(workspaceId);
  const customers = await db.customers.bulkGet(orders.map((o) => o.customer_id));
  const items = await db.layaway_order_items.where('layaway_id').anyOf(orders.map((o) => o.id)).toArray();
  const names = new Map<string, string[]>();
  for (const item of items) {
    names.set(item.layaway_id, [...(names.get(item.layaway_id) ?? []), item.quantity === 1 ? item.product_name : `${item.product_name} × ${item.quantity}`]);
  }
  return orders.map((order, i) => ({ ...order, customer: customers[i], items: names.get(order.id)?.join(', ') ?? '' }));
}

export const LayawayScreen: React.FC<Partial<ScreenProps>> = ({ onNavigate, params }) => {
  const { t } = useTranslation(['customers', 'nav']);
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canSell = usePermission('pos.sell');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('active');
  const [viewing, setViewing] = useState(params?.id ?? null);
  const [paying, setPaying] = useState<string | null>(null);
  const [creating, setCreating] = useState<{ customerId?: string } | null>(params?.new && canSell ? { customerId: params.customer } : null);
  const { data, failed, retry } = useLoaded(() => loadOrders(workspaceId), [workspaceId]);

  const all = data ?? [];
  const active = all.filter((o) => o.status === 'active');
  const needle = query.trim().toLowerCase();
  const rows = all.filter((o) =>
    (filter === 'all' || o.status === filter)
    && (!needle || o.order_number.toLowerCase().includes(needle) || (o.customer && matchesCustomer(o.customer, query))));
  const dash = <span className="text-ink-faint">–</span>;
  const age = (o: Row) => differenceInCalendarDays(new Date(), new Date(o.created_at));

  const columns: Column<Row>[] = [
    { key: 'number', header: t('layaway.order'), sortValue: (o) => o.order_number, className: 'whitespace-nowrap', cell: (o) => <span className="font-mono">{o.order_number}</span> },
    {
      key: 'customer', header: t('list.name'), sortValue: (o) => o.customer?.name, className: 'whitespace-nowrap',
      cell: (o) => (
        <div className="max-w-44">
          <div className="truncate font-medium" title={o.customer?.name}>{o.customer?.name ?? dash}</div>
          {o.customer?.phone && <div className="truncate text-ink-faint">{o.customer.phone}</div>}
        </div>
      ),
    },
    { key: 'items', header: t('layaway.items'), className: 'w-full max-w-0', cell: (o) => <div className="truncate" title={o.items}>{o.items || dash}</div> },
    { key: 'total', header: t('layaway.total'), align: 'right', sortValue: (o) => o.total, cell: (o) => money(o.total) },
    { key: 'paid', header: t('layaway.paidSoFar'), align: 'right', className: 'hidden xl:table-cell', sortValue: (o) => o.total - o.balance_due, cell: (o) => money(roundMoney(o.total - o.balance_due)) },
    { key: 'left', header: t('layaway.left'), align: 'right', sortValue: (o) => (o.status === 'active' ? o.balance_due : 0), cell: (o) => (o.status === 'active' ? <span className="font-medium">{money(o.balance_due)}</span> : dash) },
    { key: 'age', header: t('layaway.age'), align: 'right', sortValue: age, cell: (o) => (age(o) === 0 ? t('layaway.today') : t('layaway.days', { count: age(o) })) },
    ...(filter === 'all' ? [{ key: 'status', header: t('layaway.status'), cell: (o: Row) => <Badge tone={TONE[o.status]}>{t(`layaway.state.${o.status}`)}</Badge> }] : []),
  ];

  const newButton = canSell ? <Button variant="primary" icon={Plus} onClick={() => setCreating({})}>{t('layaway.new')}</Button> : undefined;
  const empty = all.length > 0
    ? <EmptyState icon={SearchX} title={t('layaway.noMatch')} action={<Button onClick={() => { if (!needle || filter === 'all') setQuery(''); setFilter('all'); }}>{t('layaway.showAll')}</Button>} />
    : <EmptyState icon={Clock} title={t('layaway.empty')} hint={t('layaway.emptyHint')} action={newButton} />;

  return (
    <Page
      title={t('screen.layaway', { ns: 'nav' })}
      actions={newButton}
      toolbar={
        <>
          <SearchInput autoFocus value={query} onChange={setQuery} placeholder={t('layaway.search')} className="w-96" />
          <Segmented
            label={t('layaway.status')}
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'active', label: t('layaway.state.active'), count: active.length },
              { value: 'completed', label: t('layaway.state.completed') },
              { value: 'cancelled', label: t('layaway.state.cancelled') },
              { value: 'all', label: t('debt.all') },
            ]}
          />
        </>
      }
    >
      {failed ? <LoadError onRetry={retry} /> : (
        <>
          <StatStrip
            stats={[
              { label: t('layaway.openOrders'), value: formatNumber(active.length) },
              { label: t('layaway.openValue'), value: money(sumMoney(active.map((o) => o.total))) },
              { label: t('layaway.collected'), value: money(sumMoney(active.map((o) => o.total - o.balance_due))) },
              { label: t('layaway.outstanding'), value: money(sumMoney(active.map((o) => o.balance_due))) },
            ]}
          />
          <div className="rounded-xl border border-line bg-surface">
            <DataTable
              key={`${needle}-${filter}`}
              columns={columns}
              rows={rows}
              rowKey={(o) => o.id}
              onRowClick={(o) => setViewing(o.id)}
              actions={canSell ? (o) => (o.status === 'active' && o.balance_due > 0
                ? <IconButton icon={Banknote} label={t('layaway.takePaymentFor', { number: o.order_number })} onClick={() => setPaying(o.id)} />
                : <span className="h-10 w-10" />) : undefined}
              loading={!data}
              empty={empty}
              caption={t('screen.layaway', { ns: 'nav' })}
            />
          </div>
        </>
      )}
      {viewing && <ViewLayawayModal layawayId={viewing} onClose={() => setViewing(null)} onRecordPayment={() => setPaying(viewing)} onNavigate={onNavigate} />}
      {paying && <RecordPaymentModal layawayId={paying} onClose={() => setPaying(null)} />}
      {creating && <CreateLayawayModal customerId={creating.customerId} onClose={() => setCreating(null)} onCreated={(id) => { setCreating(null); setViewing(id); }} />}
    </Page>
  );
};

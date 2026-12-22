import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Gift, Pencil, SearchX, Trash2, UserPlus, Users } from 'lucide-react';
import { useSettingsStore } from '@pulse/core-logic';
import { Badge, Button, DataTable, EmptyState, IconButton, Page, SearchInput, type Column } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { formatDate, formatNumber, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { GiftCardsDialog } from '../pos/GiftCardsDialog';
import { LoadError, useLoaded } from '../reports/shared';
import { CustomerFormDialog } from './CustomerFormDialog';
import { CustomerProfileScreen } from './CustomerProfileScreen';
import { loadCustomerRows, matchesCustomer, type CustomerRow } from './data';
import { useDeleteCustomer } from './useDeleteCustomer';

export const CustomersScreen: React.FC<Partial<ScreenProps>> = ({ onNavigate, params }) => {
  const { t } = useTranslation(['customers', 'nav']);
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canEdit = usePermission('customers.edit');
  const canDelete = usePermission('customers.delete');
  const [query, setQuery] = useState('');
  const [openId, setOpenId] = useState(params?.id ?? null);
  const [editing, setEditing] = useState<CustomerRow | 'new' | null>(params?.new && canEdit ? 'new' : null);
  const [giftCards, setGiftCards] = useState(false);
  const remove = useDeleteCustomer();
  const { data, failed, retry } = useLoaded(() => loadCustomerRows(workspaceId), [workspaceId]);

  if (openId) return <CustomerProfileScreen customerId={openId} onBack={() => setOpenId(null)} onNavigate={onNavigate} />;

  const rows = (data ?? []).filter((r) => matchesCustomer(r.customer, query));
  const dash = <span className="text-ink-faint">–</span>;

  const columns: Column<CustomerRow>[] = [
    {
      key: 'name', header: t('list.name'), sortValue: (r) => r.customer.name, className: 'w-full max-w-0',
      cell: ({ customer }) => (
        <>
          <div className="truncate font-medium" title={customer.name}>{customer.name}</div>
          {customer.email && <div className="truncate text-ink-faint">{customer.email}</div>}
        </>
      ),
    },
    { key: 'phone', header: t('list.phone'), className: 'whitespace-nowrap', sortValue: (r) => r.customer.phone, cell: (r) => r.customer.phone || dash },
    { key: 'visits', header: t('list.visits'), align: 'right', className: 'hidden xl:table-cell', sortValue: (r) => r.visits, cell: (r) => formatNumber(r.visits) },
    { key: 'spent', header: t('list.spent'), align: 'right', sortValue: (r) => r.spent, cell: (r) => money(r.spent) },
    { key: 'last', header: t('list.lastVisit'), align: 'right', className: 'hidden xl:table-cell', sortValue: (r) => r.lastVisit, cell: (r) => (r.lastVisit ? formatDate(r.lastVisit) : dash) },
    {
      key: 'points', header: t('list.points'), align: 'right', sortValue: (r) => r.customer.points,
      cell: ({ customer }) => (
        <span className="inline-flex items-center justify-end gap-2">
          {formatNumber(customer.points ?? 0)}
          <Badge tone="neutral">{t(`tier.${customer.tier ?? 'bronze'}`)}</Badge>
        </span>
      ),
    },
    { key: 'credit', header: t('list.credit'), align: 'right', sortValue: (r) => r.customer.credit_balance ?? 0, cell: (r) => ((r.customer.credit_balance ?? 0) > 0 ? money(r.customer.credit_balance) : dash) },
    { key: 'debt', header: t('list.debt'), align: 'right', sortValue: (r) => r.owes, cell: (r) => (r.owes > 0 ? <span className="font-medium text-warn">{money(r.owes)}</span> : dash) },
  ];

  const newButton = canEdit ? <Button variant="primary" icon={UserPlus} onClick={() => setEditing('new')}>{t('list.new')}</Button> : undefined;
  const empty = query
    ? <EmptyState icon={SearchX} title={t('list.noMatch', { query })} action={<Button onClick={() => setQuery('')}>{t('list.clearSearch')}</Button>} />
    : <EmptyState icon={Users} title={t('list.empty')} hint={t('list.emptyHint')} action={newButton} />;

  return (
    <Page
      title={t('screen.customers', { ns: 'nav' })}
      actions={
        <>
          <Button icon={Gift} onClick={() => setGiftCards(true)}>{t('list.giftCards')}</Button>
          {newButton}
        </>
      }
      toolbar={<SearchInput autoFocus value={query} onChange={setQuery} placeholder={t('list.search')} className="w-80" />}
    >
      {failed ? <LoadError onRetry={retry} /> : (
        <div className="rounded-xl border border-line bg-surface">
          <DataTable
            key={query}
            columns={columns}
            rows={rows}
            rowKey={(r) => r.customer.id}
            onRowClick={(r) => setOpenId(r.customer.id)}
            actions={canEdit || canDelete ? (r) => (
              <>
                {canEdit && <IconButton size="sm" icon={Pencil} label={t('list.edit', { name: r.customer.name })} onClick={() => setEditing(r)} />}
                {canDelete && <IconButton size="sm" tone="danger" icon={Trash2} label={t('list.delete', { name: r.customer.name })} onClick={() => void remove(r.customer.id, r.customer.name, r.customer.credit_balance ?? 0)} />}
              </>
            ) : undefined}
            loading={!data}
            empty={empty}
            initialSort={{ key: 'name' }}
            caption={t('screen.customers', { ns: 'nav' })}
          />
        </div>
      )}
      {editing && (
        <CustomerFormDialog
          customer={editing === 'new' ? undefined : editing.customer}
          onClose={() => setEditing(null)}
          onSaved={editing === 'new' ? setOpenId : undefined}
        />
      )}
      <GiftCardsDialog open={giftCards} onClose={() => setGiftCards(false)} />
    </Page>
  );
};

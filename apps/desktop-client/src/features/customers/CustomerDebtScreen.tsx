import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Plus, SearchX, Wallet } from 'lucide-react';
import { db, sumMoney, useSettingsStore, type CustomerDebtAccount, type LocalCustomer } from '@pulse/core-logic';
import { Badge, Button, DataTable, EmptyState, Page, SearchInput, Segmented, StatStrip, type Column } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { formatDate, formatNumber, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { LoadError, useLoaded } from '../reports/shared';
import { matchesCustomer } from './data';
import { DebtAccountView } from './DebtAccountView';
import { OpenAccountDialog } from './DebtDialogs';

type Row = CustomerDebtAccount & { customer?: LocalCustomer };
type Filter = 'all' | 'owing' | 'suspended';

export const CustomerDebtScreen: React.FC<Partial<ScreenProps>> = ({ onNavigate, params }) => {
  const { t } = useTranslation(['customers', 'nav']);
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canManage = usePermission('customers.credit');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [adding, setAdding] = useState<{ customer?: LocalCustomer } | null>(null);
  const { data, failed, retry } = useLoaded(async (): Promise<Row[]> => {
    const accounts = await db.customer_debt_accounts.where('workspace_id').equals(workspaceId).filter((a) => a.status !== 'closed').toArray();
    const customers = await db.customers.bulkGet(accounts.map((a) => a.customer_id));
    return accounts.map((account, i) => ({ ...account, customer: customers[i] }));
  }, [workspaceId]);

  // A link names an account, or a customer who may not have one yet
  const wanted = params?.id;
  useEffect(() => {
    if (!wanted) return;
    void (async () => {
      const account = (await db.customer_debt_accounts.get(wanted))
        ?? (await db.customer_debt_accounts.where('customer_id').equals(wanted).filter((a) => a.status !== 'closed').first());
      if (account) return setOpenId(account.id);
      const customer = await db.customers.get(wanted);
      if (customer && !customer._deleted && canManage) setAdding({ customer });
    })();
  }, [wanted, canManage]);

  const dialog = canManage && adding && (
    <OpenAccountDialog initial={adding.customer} onClose={() => setAdding(null)} onOpened={(id) => { setAdding(null); setOpenId(id); }} />
  );
  // An account reached through a link goes back to that customer's profile, not to the list
  const back = async () => {
    const account = wanted && openId ? await db.customer_debt_accounts.get(openId) : undefined;
    if (onNavigate && account && (account.id === wanted || account.customer_id === wanted)) onNavigate('customers', { id: account.customer_id });
    else setOpenId(null);
  };
  if (openId) return <DebtAccountView accountId={openId} onBack={() => void back()} onNavigate={onNavigate} />;

  const all = data ?? [];
  const owing = all.filter((a) => a.current_balance > 0);
  const suspended = all.filter((a) => a.status === 'suspended');
  const rows = (filter === 'owing' ? owing : filter === 'suspended' ? suspended : all)
    .filter((a) => !query.trim() || (a.customer && matchesCustomer(a.customer, query)));
  const name = (a: Row) => a.customer?.name ?? t('debt.unknownCustomer');
  const over = (a: Row) => a.credit_limit > 0 && a.current_balance >= a.credit_limit;

  const columns: Column<Row>[] = [
    {
      key: 'name', header: t('list.name'), sortValue: name, className: 'w-full max-w-0',
      cell: (a) => (
        <>
          <div className="truncate font-medium" title={name(a)}>{name(a)}</div>
          {a.customer?.phone && <div className="truncate text-ink-faint">{a.customer.phone}</div>}
        </>
      ),
    },
    {
      key: 'status', header: t('layaway.status'), className: 'whitespace-nowrap',
      cell: (a) => (a.status === 'suspended' ? <Badge tone="warn">{t('debt.status.suspended')}</Badge> : over(a) ? <Badge tone="bad">{t('debt.atLimit')}</Badge> : <Badge>{t('debt.status.active')}</Badge>),
    },
    { key: 'balance', header: t('debt.owed'), align: 'right', sortValue: (a) => a.current_balance, cell: (a) => <span className={a.current_balance > 0 ? 'font-medium text-warn' : undefined}>{money(a.current_balance)}</span> },
    { key: 'limit', header: t('debt.limit'), align: 'right', sortValue: (a) => a.credit_limit || null, cell: (a) => (a.credit_limit > 0 ? money(a.credit_limit) : <span className="text-ink-faint">{t('debt.noLimit')}</span>) },
    { key: 'last', header: t('debt.lastMovement'), align: 'right', sortValue: (a) => a.last_transaction_at, cell: (a) => (a.last_transaction_at ? formatDate(a.last_transaction_at) : <span className="text-ink-faint">–</span>) },
  ];

  const openButton = canManage ? <Button variant="primary" icon={Plus} onClick={() => setAdding({})}>{t('debt.open')}</Button> : undefined;
  const empty = query || filter !== 'all'
    ? <EmptyState icon={SearchX} title={t('debt.noMatch')} action={<Button onClick={() => { setQuery(''); setFilter('all'); }}>{t('list.clearSearch')}</Button>} />
    : <EmptyState icon={Wallet} title={t('debt.empty')} hint={t('debt.registerHint')} action={openButton} />;

  return (
    <Page
      title={t('screen.customerDebt', { ns: 'nav' })}
      subtitle={t('debt.registerHint')}
      actions={openButton}
      toolbar={
        <>
          <SearchInput autoFocus value={query} onChange={setQuery} placeholder={t('list.search')} className="w-80" />
          <Segmented
            label={t('layaway.status')}
            value={filter}
            onChange={setFilter}
            options={[
              { value: 'all', label: t('debt.all'), count: all.length },
              { value: 'owing', label: t('debt.owing'), count: owing.length },
              { value: 'suspended', label: t('debt.status.suspended'), count: suspended.length },
            ]}
          />
        </>
      }
    >
      {failed ? <LoadError onRetry={retry} /> : (
        <>
          <StatStrip
            stats={[
              { label: t('debt.totalOwed'), value: money(sumMoney(all.map((a) => a.current_balance))) },
              { label: t('debt.accountsOwing'), value: formatNumber(owing.length) },
              { label: t('debt.atLimit'), value: formatNumber(all.filter(over).length) },
            ]}
          />
          <div className="rounded-xl border border-line bg-surface">
            <DataTable
              key={`${query}-${filter}`}
              columns={columns}
              rows={rows}
              rowKey={(a) => a.id}
              onRowClick={(a) => setOpenId(a.id)}
              loading={!data}
              empty={empty}
              initialSort={{ key: 'balance', desc: true }}
              caption={t('screen.customerDebt', { ns: 'nav' })}
            />
          </div>
        </>
      )}
      {dialog}
    </Page>
  );
};

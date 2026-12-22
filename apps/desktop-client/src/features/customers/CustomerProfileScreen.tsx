import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Clock, Gift, Pencil, ShoppingBag, Trash2, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { db, LayawayService, logActivity, LOYALTY, roundMoney, useAuthStore, useSettingsStore, type CreditTransaction, type LayawayOrder } from '@pulse/core-logic';
import { Badge, Button, DataTable, EmptyState, Field, Input, Modal, Page, Panel, SkeletonRows, StatStrip, Textarea, type Column } from '../../components/ui';
import { usePermission } from '../../hooks/usePermission';
import { formatDate, formatDateTime, formatNumber, money, parseAmount } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { useUnsavedChanges, mayLeave } from '../../lib/unsaved';
import { saleNumber, withItems, type SaleWithItems } from '../reports/data';
import { LoadError, useLoaded } from '../reports/shared';
import { itemsSummary, methodLabel } from '../sales/labels';
import { CustomerFormDialog } from './CustomerFormDialog';
import { useDeleteCustomer } from './useDeleteCustomer';
import { accountsByCustomer, giveStoreCredit, salesFigures, saveNotes } from './data';

interface Props {
  customerId: string;
  onBack: () => void;
  onNavigate?: ScreenProps['onNavigate'];
}

async function loadProfile(customerId: string, workspaceId: string) {
  const customer = await db.customers.get(customerId);
  if (!customer || customer._deleted) return null;
  const [sales, figures, accounts, layaways, credit] = await Promise.all([
    db.sales.where('customer_id').equals(customerId).toArray().then(withItems),
    salesFigures(workspaceId),
    accountsByCustomer(workspaceId),
    LayawayService.getLayawayOrders(customer.workspace_id, { customerId }),
    db.credit_transactions.where('customer_id').equals(customerId).toArray(),
  ]);
  sales.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));
  credit.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return { customer, sales, figures: figures.get(customerId) ?? { visits: 0, spent: 0, lastVisit: undefined }, account: accounts.get(customerId), layaways, credit };
}

export const CustomerProfileScreen: React.FC<Props> = ({ customerId, onBack, onNavigate }) => {
  const { t } = useTranslation('customers');
  const { t: reportText } = useTranslation('reports');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const hasPermission = useAuthStore((s) => s.hasPermission);
  const canEdit = usePermission('customers.edit');
  const canDelete = usePermission('customers.delete');
  const canCredit = usePermission('customers.credit');
  const [editing, setEditing] = useState(false);
  const [givingCredit, setGivingCredit] = useState(false);
  const remove = useDeleteCustomer();
  const { data, failed, retry } = useLoaded(() => loadProfile(customerId, workspaceId), [customerId, workspaceId]);

  const back = async () => { if (await mayLeave()) onBack(); };
  const backButton = <Button variant="ghost" icon={ArrowLeft} onClick={back}>{t('back')}</Button>;

  if (!data) {
    return (
      <Page title={t('profile.title')} actions={backButton}>
        {failed ? <LoadError onRetry={retry} /> : data === null ? <EmptyState title={t('profile.gone')} action={<Button onClick={onBack}>{t('profile.backToList')}</Button>} /> : <SkeletonRows />}
      </Page>
    );
  }

  const { customer, sales, figures, account, layaways, credit } = data;
  const points = customer.points ?? 0;
  const next = [...LOYALTY.tiers].reverse().find((tier) => tier.points > points);
  const owes = account?.current_balance ?? 0;
  const creditBalance = customer.credit_balance ?? 0;
  const canSales = Boolean(onNavigate) && (hasPermission('pos.sell') || hasPermission('reports.view'));

  const saleColumns: Column<SaleWithItems>[] = [
    { key: 'number', header: t('profile.receipt'), cell: (s) => <span className="font-mono">{saleNumber(s)}</span> },
    { key: 'date', header: t('profile.date'), className: 'whitespace-nowrap', sortValue: (s) => s.created_at, cell: (s) => formatDateTime(s.created_at) },
    {
      key: 'items', header: t('profile.items'), className: 'w-full max-w-0',
      cell: (s) => <div className="truncate" title={itemsSummary(s.items)}>{itemsSummary(s.items)}</div>,
    },
    {
      key: 'method', header: t('profile.paidWith'), className: 'whitespace-nowrap',
      cell: (s) => (s.status === 'void' ? <Badge tone="bad">{reportText('state.void')}</Badge> : (s.refunded_amount ?? 0) > 0 ? <Badge tone="warn">{t('profile.refunded', { amount: money(s.refunded_amount) })}</Badge> : methodLabel(s, reportText)),
    },
    { key: 'total', header: t('profile.total'), align: 'right', sortValue: (s) => s.total_amount, cell: (s) => money(s.total_amount) },
  ];

  const layawayColumns: Column<LayawayOrder>[] = [
    { key: 'number', header: t('layaway.order'), cell: (o) => <span className="font-mono">{o.order_number}</span> },
    { key: 'date', header: t('profile.date'), cell: (o) => formatDate(o.created_at) },
    { key: 'status', header: t('layaway.status'), cell: (o) => <Badge tone={o.status === 'active' ? 'accent' : o.status === 'completed' ? 'good' : 'neutral'}>{t(`layaway.state.${o.status}`)}</Badge> },
    { key: 'total', header: t('layaway.total'), align: 'right', cell: (o) => money(o.total) },
    { key: 'left', header: t('layaway.left'), align: 'right', cell: (o) => (o.status === 'active' ? money(o.balance_due) : <span className="text-ink-faint">–</span>) },
  ];

  const creditColumns: Column<CreditTransaction>[] = [
    { key: 'date', header: t('profile.date'), className: 'whitespace-nowrap', cell: (c) => formatDateTime(c.created_at) },
    { key: 'type', header: t('profile.what'), cell: (c) => t(`credit.type.${c.type}`) },
    // The register writes its own English reason on redemptions; the type already says it
    { key: 'reason', header: t('credit.reason'), className: 'w-full max-w-0', cell: (c) => <div className="truncate" title={c.reason}>{c.type === 'redeemed' ? '' : c.reason}</div> },
    { key: 'amount', header: t('profile.amount'), align: 'right', cell: (c) => `${c.type === 'redeemed' || c.type === 'expired' ? '−' : '+'}${money(Math.abs(c.amount))}` },
    { key: 'after', header: t('profile.balanceAfter'), align: 'right', cell: (c) => money(c.balance_after) },
  ];

  return (
    <Page
      title={customer.name}
      subtitle={[customer.phone, customer.email].filter(Boolean).join(', ') || t('noContact')}
      actions={
        <>
          {backButton}
          {canDelete && <Button variant="danger-ghost" icon={Trash2} onClick={async () => { if (await remove(customer.id, customer.name, creditBalance)) onBack(); }}>{t('delete.short')}</Button>}
          {canEdit && <Button variant="primary" icon={Pencil} onClick={() => setEditing(true)}>{t('profile.edit')}</Button>}
        </>
      }
    >
      <StatStrip
        stats={[
          { label: t('list.spent'), value: money(figures.spent), hint: figures.visits ? t('profile.average', { amount: money(roundMoney(figures.spent / figures.visits)) }) : undefined },
          { label: t('list.visits'), value: formatNumber(figures.visits), hint: figures.lastVisit ? t('profile.last', { date: formatDate(figures.lastVisit) }) : t('profile.never') },
          { label: t('list.points'), value: formatNumber(points), hint: t(`tier.${customer.tier ?? 'bronze'}`) },
          { label: t('list.credit'), value: money(creditBalance) },
          { label: t('list.debt'), value: money(owes), tone: owes > 0 ? 'warn' : 'neutral', hint: account?.status === 'suspended' ? t('debt.suspended') : undefined },
        ]}
      />
      <p className="text-sm text-ink-muted">
        {t('profile.loyaltyRule', { amount: money(LOYALTY.spendPerPoint) })}
        {next && ` ${t('profile.toNext', { count: next.points - points, tier: t(`tier.${next.tier}`) })}`}
      </p>
      {(customer.tags?.length ?? 0) > 0 && (
        <div className="flex flex-wrap items-center gap-2" aria-label={t('profile.tags')}>
          {customer.tags.map((tag) => <Badge key={tag}>{tag}</Badge>)}
        </div>
      )}

      <Panel title={t('profile.purchases')} flush>
        <DataTable
          columns={saleColumns}
          rows={sales}
          rowKey={(s) => s.id}
          onRowClick={canSales ? (s) => onNavigate?.('sales', { id: s.id }) : undefined}
          pageSize={8}
          empty={<EmptyState icon={ShoppingBag} title={t('profile.noPurchases')} hint={t('profile.noPurchasesHint')} />}
        />
      </Panel>

      {hasPermission('pos.sell') && (
        <Panel title={t('profile.layaways')} flush actions={onNavigate && <Button size="sm" onClick={() => onNavigate('layaway', { new: '1', customer: customer.id })}>{t('layaway.new')}</Button>}>
          <DataTable
            columns={layawayColumns}
            rows={layaways}
            rowKey={(o) => o.id}
            onRowClick={onNavigate ? (o) => onNavigate('layaway', { id: o.id }) : undefined}
            pageSize={5}
            empty={<EmptyState className="!py-6" icon={Clock} title={t('profile.noLayaways')} />}
          />
        </Panel>
      )}

      <Panel
        title={t('profile.debt')}
        actions={canCredit && onNavigate && (
          <Button size="sm" icon={Wallet} onClick={() => onNavigate('customer-debt', { id: customer.id })}>{t(account ? 'profile.openDebt' : 'debt.open')}</Button>
        )}
      >
        <p className="text-sm text-ink-muted">
          {!account ? t('profile.noDebtAccount')
            : t(account.credit_limit > 0 ? 'profile.debtWithLimit' : 'profile.debtNoLimit', { amount: money(owes), limit: money(account.credit_limit) })}
        </p>
      </Panel>

      <Panel title={t('profile.credit')} flush actions={canCredit && <Button size="sm" icon={Gift} onClick={() => setGivingCredit(true)}>{t('credit.give')}</Button>}>
        <DataTable
          columns={creditColumns}
          rows={credit}
          rowKey={(c) => c.id}
          pageSize={5}
          empty={<EmptyState className="!py-6" icon={Gift} title={creditBalance > 0 ? t('profile.creditNoHistory', { amount: money(creditBalance) }) : t('profile.noCredit')} />}
        />
      </Panel>

      <Notes key={customer.id} customerId={customer.id} name={customer.name} saved={customer.notes ?? ''} canEdit={canEdit} />

      {editing && <CustomerFormDialog customer={customer} onClose={() => setEditing(false)} />}
      {givingCredit && <CreditDialog customerId={customer.id} name={customer.name} balance={creditBalance} onClose={() => setGivingCredit(false)} />}
    </Page>
  );
};

const Notes: React.FC<{ customerId: string; name: string; saved: string; canEdit: boolean }> = ({ customerId, name, saved, canEdit }) => {
  const { t } = useTranslation('customers');
  const [text, setText] = useState(saved);
  const [saving, setSaving] = useState(false);
  const changed = text.trim() !== saved;
  useUnsavedChanges(changed);

  const save = async () => {
    if (!canEdit) return;
    setSaving(true);
    try {
      await saveNotes(customerId, text);
      await logActivity('update', 'customer', t('log.notes', { name }), customerId);
      toast.success(t('form.saved', { name }));
    } catch (error) {
      console.error('Notes were not saved:', error);
      toast.error(t('error.save'));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Panel title={t('profile.notes')} actions={canEdit && changed && <Button size="sm" variant="primary" loading={saving} onClick={save}>{t('profile.saveNotes')}</Button>}>
      <Textarea aria-label={t('profile.notes')} value={text} onChange={(e) => setText(e.target.value)} readOnly={!canEdit} placeholder={t('profile.notesPlaceholder')} />
    </Panel>
  );
};

const CreditDialog: React.FC<{ customerId: string; name: string; balance: number; onClose: () => void }> = ({ customerId, name, balance, onClose }) => {
  const { t } = useTranslation('customers');
  const canCredit = usePermission('customers.credit');
  const [amountText, setAmountText] = useState('');
  const [reason, setReason] = useState('');
  const [tried, setTried] = useState(false);
  const [saving, setSaving] = useState(false);
  const amount = parseAmount(amountText);

  const save = async () => {
    if (!canCredit) return;
    setTried(true);
    if (!(amount >= 0.01) || !reason.trim()) return;
    const { currentUser, currentCashier } = useAuthStore.getState();
    const userId = (currentUser ?? currentCashier)?.id;
    if (!userId) return;
    setSaving(true);
    try {
      await giveStoreCredit(customerId, amount, reason, userId);
      await logActivity('update', 'customer', t('log.credit', { amount: money(amount), name, reason: reason.trim() }), customerId);
      toast.success(t('credit.given', { amount: money(amount), name }));
      onClose();
    } catch (error) {
      console.error('Store credit was not saved:', error);
      toast.error(t('error.save'));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="sm"
      title={t('credit.give')}
      description={t('credit.explain', { name })}
      onClose={onClose}
      onSubmit={save}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving}>{t('credit.give')}</Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field
          label={t('credit.amount')}
          required
          error={tried && !(amount >= 0.01) ? t('pay.invalid') : undefined}
          hint={amount >= 0.01 ? t('credit.after', { amount: money(roundMoney(balance + amount)) }) : undefined}
        >
          <Input inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
        </Field>
        <Field label={t('credit.reason')} required error={tried && !reason.trim() ? t('credit.reasonMissing') : undefined}>
          <Input value={reason} onChange={(e) => setReason(e.target.value)} autoComplete="off" />
        </Field>
      </div>
    </Modal>
  );
};

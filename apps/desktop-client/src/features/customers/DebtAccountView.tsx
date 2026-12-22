import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowLeft, Banknote, Lock, Pause, Play, Plus, Printer, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { db, DebtService, logActivity, roundMoney, signedInPerson, type DebtTransaction } from '@pulse/core-logic';
import { Badge, Button, confirm, DataTable, EmptyState, IconButton, Page, Panel, SkeletonRows, StatStrip, type Column } from '../../components/ui';
import { useBusiness } from '../../hooks/useBusiness';
import { usePermission } from '../../hooks/usePermission';
import { formatDate, formatDateTime, money } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { saleNumber } from '../reports/data';
import { LoadError, useLoaded, useStaffNames } from '../reports/shared';
import { ChargeDialog, debtError, LimitDialog } from './DebtDialogs';
import { PaymentDialog, type Tender } from './PaymentDialog';
import { printSlip } from './slip';

interface Props {
  accountId: string;
  onBack: () => void;
  onNavigate?: ScreenProps['onNavigate'];
}

type Movement = DebtTransaction & { method?: string; saleId?: string; saleLabel?: string };

async function loadAccount(accountId: string) {
  const account = await db.customer_debt_accounts.get(accountId);
  if (!account) return null;
  const [customer, rows, drawer] = await Promise.all([
    db.customers.get(account.customer_id),
    DebtService.getTransactions(accountId),
    db.cash_transactions.where('workspace_id').equals(account.workspace_id).filter((m) => m.source === 'debt').toArray(),
  ]);
  const sales = await db.sales.bulkGet(rows.map((r) => r.reference_id ?? ''));
  const methods = new Map(drawer.map((m) => [m.reference_id, m.method ?? 'cash']));
  const movements: Movement[] = rows.map((row, i) => {
    const sale = sales[i];
    return { ...row, method: methods.get(row.id), saleId: sale?.id, saleLabel: sale && saleNumber(sale) };
  });
  return { account, customer, movements };
}

export const DebtAccountView: React.FC<Props> = ({ accountId, onBack, onNavigate }) => {
  const { t } = useTranslation('customers');
  const canManage = usePermission('customers.credit');
  const canViewSales = usePermission('pos.sell');
  const shop = useBusiness();
  const names = useStaffNames();
  const [dialog, setDialog] = useState<'pay' | 'charge' | 'limit' | null>(null);
  const [busy, setBusy] = useState(false);
  const { data, failed, retry } = useLoaded(() => loadAccount(accountId), [accountId]);

  const backButton = <Button variant="ghost" icon={ArrowLeft} onClick={onBack}>{t('back')}</Button>;
  if (!data) {
    return (
      <Page title={t('debt.accountTitle')} actions={backButton}>
        {failed ? <LoadError onRetry={retry} /> : data === null ? <EmptyState title={t('debt.gone')} /> : <SkeletonRows />}
      </Page>
    );
  }

  const { account, customer, movements } = data;
  const name = customer?.name ?? t('debt.unknownCustomer');
  const balance = account.current_balance;
  const limit = account.credit_limit;
  const suspended = account.status === 'suspended';
  const closed = account.status === 'closed';
  const kind = (m: Movement) => t(`debt.type.${m.type}`);

  const toggle = async () => {
    if (!canManage) return;
    setBusy(true);
    try {
      await (suspended ? DebtService.reactivateAccount(account.id) : DebtService.suspendAccount(account.id));
      await logActivity('update', 'debt', t(suspended ? 'log.reactivated' : 'log.suspended', { name }), account.id);
      toast.success(t(suspended ? 'debt.reactivated' : 'debt.suspendedDone', { name }));
    } catch (error) {
      console.error('Account was not changed:', error);
      toast.error(t('error.save'));
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    if (!canManage) return;
    const ok = await confirm({ title: t('debt.closeTitle', { name }), message: t('debt.closeMessage'), confirmLabel: t('debt.close'), danger: true });
    if (!ok) return;
    try {
      await DebtService.closeAccount(account.id);
      await logActivity('update', 'debt', t('log.accountClosed', { name }), account.id);
      toast.success(t('debt.closed', { name }));
      onBack();
    } catch (error) {
      console.error('Account was not closed:', error);
      toast.error(debtError(error, t));
    }
  };

  const printPayment = (amount: number, method: string, after: number, when?: string) => void printSlip({
    title: t('slip.debtPayment'),
    shop,
    rows: [
      [t('slip.customer'), name],
      [t('profile.date'), formatDateTime(when ?? new Date())],
      [t('slip.paid'), money(amount)],
      [t('pay.method'), t(`pay.${method}`)],
      null,
      [t('slip.stillOwed'), money(after)],
    ],
  });

  const printStatement = () => void printSlip({
    title: t('slip.statement'),
    shop,
    rows: [
      [t('slip.customer'), name],
      null,
      ...[...movements].reverse().map((m): [string, string] => [`${formatDate(m.created_at)} ${kind(m)}`, `${m.amount < 0 ? '−' : '+'}${money(Math.abs(m.amount))}`]),
      null,
      [t('slip.stillOwed'), money(balance)],
    ],
  });

  const pay = async (amount: number, method: Tender, note: string) => {
    if (!canManage) return;
    const userId = signedInPerson()?.id;
    if (!userId) throw new Error('NOT_SIGNED_IN');
    const paid = await DebtService.takePayment({ accountId: account.id, amount, method, notes: note || undefined, userId, reason: name });
    await logActivity('update', 'debt', t('log.payment', { amount: money(amount), name, method: t(`pay.${method}`) }), account.id);
    toast.success(t('debt.paid', { amount: money(amount), name }), {
      action: { label: t('slip.print'), onClick: () => printPayment(amount, method, paid.balance_after, paid.created_at) },
    });
    setDialog(null);
  };

  const columns: Column<Movement>[] = [
    { key: 'date', header: t('profile.date'), className: 'whitespace-nowrap', cell: (m) => formatDateTime(m.created_at) },
    { key: 'type', header: t('profile.what'), className: 'whitespace-nowrap', cell: (m) => (m.method ? `${kind(m)}, ${t(`pay.${m.method}`).toLocaleLowerCase()}` : kind(m)) },
    {
      key: 'note', header: t('debt.details'), className: 'w-full max-w-0',
      cell: (m) => (m.saleId && onNavigate && canViewSales
        ? <button type="button" className="rounded font-medium text-accent-ink hover:underline" onClick={() => onNavigate('sales', { id: m.saleId ?? '' })}>{t('debt.sale', { number: m.saleLabel })}</button>
        : <div className="truncate" title={m.notes}>{m.saleLabel ? t('debt.sale', { number: m.saleLabel }) : m.notes}</div>),
    },
    { key: 'by', header: t('debt.by'), className: 'hidden whitespace-nowrap xl:table-cell', cell: (m) => names.get(m.created_by) ?? <span className="text-ink-faint">–</span> },
    { key: 'amount', header: t('profile.amount'), align: 'right', cell: (m) => <span className={m.amount < 0 ? 'text-good' : undefined}>{m.amount < 0 ? '−' : '+'}{money(Math.abs(m.amount))}</span> },
    { key: 'after', header: t('profile.balanceAfter'), align: 'right', cell: (m) => money(m.balance_after) },
  ];

  return (
    <Page
      title={name}
      subtitle={customer?.phone}
      actions={
        <>
          {backButton}
          {canManage && !closed && (
            <>
              <Button icon={suspended ? Play : Pause} loading={busy} onClick={toggle}>{t(suspended ? 'debt.reactivate' : 'debt.suspend')}</Button>
              {balance === 0 && <Button icon={Lock} onClick={close}>{t('debt.close')}</Button>}
              <Button icon={Plus} disabled={suspended} onClick={() => setDialog('charge')}>{t('debt.addCharge')}</Button>
              <Button variant="primary" icon={Banknote} disabled={balance <= 0} onClick={() => setDialog('pay')}>{t('debt.takePayment')}</Button>
            </>
          )}
        </>
      }
    >
      {suspended && <p className="rounded-lg bg-warn-soft px-4 py-3 text-sm text-warn">{t('debt.suspendedNote')}</p>}
      {closed && <p className="rounded-lg bg-surface-sunken px-4 py-3 text-sm text-ink-muted">{t('debt.closedNote')}</p>}
      <StatStrip
        stats={[
          { label: t('debt.owed'), value: money(balance), tone: balance > 0 ? 'warn' : 'neutral' },
          {
            label: t('debt.limit'), value: limit > 0 ? money(limit) : t('debt.noLimit'),
            hint: canManage && !closed ? t('debt.changeHint') : undefined,
            onClick: canManage && !closed ? () => setDialog('limit') : undefined,
          },
          { label: t('debt.available'), value: limit > 0 ? money(Math.max(0, roundMoney(limit - balance))) : t('debt.noLimit') },
          { label: t('layaway.status'), value: <Badge tone={suspended ? 'warn' : closed ? 'neutral' : 'good'}>{t(`debt.status.${account.status}`)}</Badge> },
        ]}
      />
      <Panel
        title={t('debt.movements')}
        flush
        actions={movements.length > 0 && <Button size="sm" icon={Printer} onClick={printStatement}>{t('debt.printStatement')}</Button>}
      >
        <DataTable
          columns={columns}
          rows={movements}
          rowKey={(m) => m.id}
          actions={(m) => (m.type === 'payment'
            ? <IconButton size="sm" icon={Printer} label={t('slip.print')} onClick={() => printPayment(Math.abs(m.amount), m.method ?? 'cash', m.balance_after, m.created_at)} />
            : <span className="h-8 w-8" />)}
          pageSize={20}
          empty={<EmptyState icon={Wallet} title={t('debt.noMovements')} hint={t('debt.registerHint')} />}
        />
      </Panel>

      {canManage && dialog === 'pay' && <PaymentDialog title={t('debt.takePayment')} description={name} due={balance} onClose={() => setDialog(null)} onPay={pay} errorText={(e) => debtError(e, t)} />}
      {canManage && dialog === 'charge' && <ChargeDialog account={account} name={name} onClose={() => setDialog(null)} />}
      {canManage && dialog === 'limit' && <LimitDialog account={account} name={name} onClose={() => setDialog(null)} />}
    </Page>
  );
};

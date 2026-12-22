import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { Percent, Users } from 'lucide-react';
import { db, logActivity, roundMoney, sumMoney, useAuthStore, useSettingsStore, type LocalUser } from '@pulse/core-logic';
import { Button, confirm, DataTable, EmptyState, Field, IconButton, Input, Modal, Page, StatStrip, type Column } from '../../components/ui';
import { formatDate, formatDateTime, formatNumber, formatPercent, money } from '../../lib/format';
import { usePermission } from '../../hooks/usePermission';
import { DateRangePicker } from '../analytics/components/DateRangePicker';
import { earnedLines, payCommission, setCommissionRate, type EarnedLine } from './commissions';
import { saleNumber, salesBetween } from './data';
import { resolvePeriod, usePeriods } from './period';
import { LoadError, rangeLabel, useLoaded, useStaffNames } from './shared';

interface SellerCommission {
  id: string;
  name: string;
  /** Only real user accounts can carry a rate */
  user?: LocalUser;
  customRules: boolean;
  salesCount: number;
  sales: number;
  earned: number;
  paid: number;
  open: number;
  lines: EarnedLine[];
}

export function CommissionReport() {
  const { t } = useTranslation(['reports', 'nav']);
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const canManage = useAuthStore((s) => s.hasPermission('employees.manage'));
  const names = useStaffNames();
  const period = usePeriods((s) => s.commissions);
  const setPeriod = usePeriods((s) => s.setPeriod);
  const range = resolvePeriod(period);
  const [rateFor, setRateFor] = useState<LocalUser | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [paying, setPaying] = useState<string | null>(null);

  const { data, failed, retry } = useLoaded(async () => {
    const users = await db.users.filter((u) => !u._deleted && (u.workspace_id ?? workspaceId) === workspaceId).toArray();
    const rules = await db.commission_rates.where('workspace_id').equals(workspaceId).filter((r) => r.is_active).toArray();
    const lines = await earnedLines(workspaceId, range);
    const sales = (await salesBetween(workspaceId, range)).filter((s) => s.status !== 'void');
    return { users, rules, lines, sales };
  }, [workspaceId, range.from.getTime(), range.to.getTime()]);

  const rows: SellerCommission[] = data
    ? [...new Set([...data.users.filter((u) => u.is_active).map((u) => u.id), ...data.lines.map((l) => l.user_id)])].map((id) => {
      const user = data.users.find((u) => u.id === id);
      const lines = data.lines.filter((l) => l.user_id === id);
      const sales = data.sales.filter((s) => s.user_id === id);
      const paid = sumMoney(lines.filter((l) => l.status === 'paid').map((l) => l.due));
      const open = sumMoney(lines.filter((l) => l.status !== 'paid').map((l) => l.due));
      return {
        id,
        name: names.get(id) ?? user?.full_name ?? t('team.unknown'),
        user,
        customRules: data.rules.some((r) => r.user_id === id),
        salesCount: sales.length,
        sales: sumMoney(sales.map((s) => s.total_amount - (s.refunded_amount ?? 0))),
        earned: roundMoney(paid + open),
        paid,
        open,
        lines,
      };
    })
    : [];
  const nobodyHasRate = data !== undefined && !rows.some((r) => r.customRules || (r.user?.commission_rate ?? 0) > 0);

  const pay = async (row: SellerCommission) => {
    if (!canManage) return;
    const ok = await confirm({
      title: t('commission.payTitle', { name: row.name }),
      message: t('commission.payMessage', { amount: money(row.open), period: rangeLabel(range) }),
      confirmLabel: t('commission.payConfirm', { amount: money(row.open) }),
    });
    if (!ok) return;
    setPaying(row.id);
    try {
      const amount = await payCommission(workspaceId, row.id, range);
      await logActivity('create', 'commission_payout', `Paid ${money(amount)} commission to ${row.name} for ${rangeLabel(range)}`, row.id);
      toast.success(t('commission.paidDone', { amount: money(amount), name: row.name }));
    } catch (error) {
      const nothing = error instanceof Error && error.message === 'NOTHING_OPEN';
      if (!nothing) console.error('Commission payout failed:', error);
      toast.error(t(nothing ? 'commission.nothingOpen' : 'commission.payFailed'));
    } finally {
      setPaying(null);
    }
  };

  const rateText = (row: SellerCommission) => {
    if (row.customRules) return t('commission.customRules');
    if (!row.user) return <span className="text-ink-faint">–</span>;
    return row.user.commission_rate ? formatPercent(row.user.commission_rate, 2) : <span className="text-ink-faint">{t('commission.noRate')}</span>;
  };

  const columns: Column<SellerCommission>[] = [
    { key: 'name', header: t('team.seller'), className: 'whitespace-nowrap', cell: (r) => r.name, sortValue: (r) => r.name },
    { key: 'count', header: t('analytics.transactions'), align: 'right', className: 'hidden xl:table-cell', cell: (r) => formatNumber(r.salesCount), sortValue: (r) => r.salesCount },
    { key: 'sales', header: t('commission.sales'), align: 'right', cell: (r) => money(r.sales), sortValue: (r) => r.sales },
    { key: 'rate', header: t('commission.rate'), align: 'right', cell: rateText, sortValue: (r) => r.user?.commission_rate ?? 0 },
    { key: 'earned', header: t('commission.earned'), align: 'right', cell: (r) => money(r.earned), sortValue: (r) => r.earned },
    { key: 'paid', header: t('commission.paid'), align: 'right', className: 'hidden xl:table-cell', cell: (r) => money(r.paid), sortValue: (r) => r.paid },
    { key: 'open', header: t('commission.open'), align: 'right', cell: (r) => <span className={r.open > 0 ? 'font-semibold' : 'text-ink-faint'}>{money(r.open)}</span>, sortValue: (r) => r.open },
  ];

  const total = (key: 'earned' | 'paid' | 'open') => money(sumMoney(rows.map((r) => r[key])));
  const detail = rows.find((r) => r.id === detailId);

  return (
    <Page
      title={t('screen.commissions', { ns: 'nav' })}
      subtitle={t('commission.subtitle')}
      toolbar={
        <>
          <DateRangePicker value={period} onChange={(next) => setPeriod('commissions', next)} />
          <span className="text-sm text-ink-muted">{rangeLabel(range)}</span>
        </>
      }
    >
      {failed ? <LoadError onRetry={retry} /> : (
        <>
          {nobodyHasRate && (
            <div className="rounded-xl border border-line bg-warn-soft px-4 py-3 text-sm text-ink" role="status">
              <p className="font-medium">{t('commission.nobodyTitle')}</p>
              <p>{t(canManage ? 'commission.nobodyHint' : 'commission.nobodyHintNoRight')}</p>
            </div>
          )}
          {data && (
            <StatStrip stats={[
              { label: t('commission.earned'), value: total('earned') },
              { label: t('commission.paid'), value: total('paid') },
              { label: t('commission.open'), value: total('open') },
            ]} />
          )}
          <div className="rounded-xl border border-line bg-surface">
            <DataTable
              columns={columns}
              rows={rows}
              loading={!data}
              rowKey={(r) => r.id}
              onRowClick={(r) => setDetailId(r.id)}
              initialSort={{ key: 'open', desc: true }}
              caption={t('screen.commissions', { ns: 'nav' })}
              empty={<EmptyState icon={Users} title={t('commission.empty')} hint={t('commission.emptyHint')} />}
              actions={canManage ? (r) => (
                <>
                  {r.user && <IconButton icon={Percent} label={t('commission.setRateFor', { name: r.name })} onClick={() => setRateFor(r.user ?? null)} />}
                  <Button size="sm" className="ml-1" disabled={r.open <= 0 || paying !== null} loading={paying === r.id} onClick={() => pay(r)}>
                    {t('commission.pay')}
                  </Button>
                </>
              ) : undefined}
            />
          </div>
        </>
      )}
      {rateFor && <RateDialog user={rateFor} onClose={() => setRateFor(null)} />}
      {detail && <SellerDialog seller={detail} period={rangeLabel(range)} onClose={() => setDetailId(null)} />}
    </Page>
  );
}

const RateDialog: React.FC<{ user: LocalUser; onClose: () => void }> = ({ user, onClose }) => {
  const { t } = useTranslation('reports');
  const canManage = usePermission('employees.manage');
  const [text, setText] = useState(user.commission_rate ? String(user.commission_rate) : '');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const name = user.full_name || user.username;

  const save = async () => {
    if (!canManage) return;
    const rate = Number(text.trim().replace(',', '.'));
    if (text.trim() === '' || !(rate >= 0 && rate <= 100)) {
      setError(t('commission.rateError'));
      return;
    }
    setSaving(true);
    try {
      await setCommissionRate(user.id, rate);
      await logActivity('update', 'user', `Commission rate of ${name} set to ${rate}%`, user.id);
      toast.success(t('commission.rateSaved', { name, rate: formatPercent(rate, 2) }));
      onClose();
    } catch (failure) {
      console.error('Commission rate was not saved:', failure);
      setError(t('commission.rateFailed'));
      setSaving(false);
    }
  };

  return (
    <Modal
      open
      size="sm"
      title={t('commission.rateTitle', { name })}
      onClose={onClose}
      onSubmit={save}
      dismissible={!saving}
      footer={
        <>
          <Button onClick={onClose} disabled={saving}>{t('commission.cancel')}</Button>
          <Button type="submit" variant="primary" loading={saving} disabled={!canManage}>{t('commission.saveRate')}</Button>
        </>
      }
    >
      <Field label={t('commission.rateLabel')} hint={t('commission.rateHint')} error={error || undefined} required>
        <Input inputMode="decimal" value={text} onChange={(e) => { setText(e.target.value); setError(''); }} />
      </Field>
    </Modal>
  );
};

const SellerDialog: React.FC<{ seller: SellerCommission; period: string; onClose: () => void }> = ({ seller, period, onClose }) => {
  const { t } = useTranslation('reports');
  const ids = seller.lines.map((l) => l.sale_id);
  const { data } = useLoaded(async () => {
    const sales = await db.sales.bulkGet([...new Set(ids)]);
    const payouts = await db.commission_payouts.where('user_id').equals(seller.id).toArray();
    return {
      numbers: new Map(sales.flatMap((s) => (s ? [[s.id, saleNumber(s)] as const] : []))),
      payouts: payouts.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '')),
    };
  }, [seller.id, ids.length]);

  // One row per sale, not per line of it
  const sales = [...new Set(ids)].map((id) => {
    const lines = seller.lines.filter((l) => l.sale_id === id);
    return {
      id,
      at: lines[0].created_at,
      rate: [...new Set(lines.map((l) => (l.rate_type === 'percentage' ? formatPercent(l.rate_value, 2) : money(l.rate_value))))].join(', '),
      amount: sumMoney(lines.map((l) => l.due)),
      paid: lines.every((l) => l.status === 'paid'),
    };
  }).sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''));

  return (
    <Modal open onClose={onClose} title={seller.name} description={period} size="md">
      <div className="space-y-5 text-sm">
        {sales.length === 0 ? <p className="text-ink-muted">{t('commission.noLines')}</p> : (
          <table className="w-full tabular-nums">
            <caption className="sr-only">{t('commission.lines')}</caption>
            <thead>
              <tr className="border-b border-line text-ink-muted">
                <th scope="col" className="pb-2 text-left font-medium">{t('sales.number')}</th>
                <th scope="col" className="pb-2 text-left font-medium">{t('sales.time')}</th>
                <th scope="col" className="pb-2 text-left font-medium">{t('sales.status')}</th>
                <th scope="col" className="pb-2 text-right font-medium">{t('commission.rate')}</th>
                <th scope="col" className="pb-2 text-right font-medium">{t('commission.amount')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {sales.map((s) => (
                <tr key={s.id}>
                  <td className="py-2 font-mono">{data?.numbers.get(s.id) ?? s.id.slice(0, 8)}</td>
                  <td className="py-2">{formatDateTime(s.at)}</td>
                  <td className="py-2">{t(s.paid ? 'commission.statePaid' : 'commission.stateOpen')}</td>
                  <td className="py-2 text-right">{s.rate}</td>
                  <td className="py-2 text-right">{money(s.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {data && data.payouts.length > 0 && (
          <section className="border-t border-line pt-4">
            <h3 className="mb-2 font-semibold text-ink">{t('commission.payouts')}</h3>
            <ul className="space-y-1">
              {data.payouts.slice(0, 10).map((p) => (
                <li key={p.id} className="flex justify-between gap-4">
                  <span className="text-ink-muted">{t('commission.payoutLine', { paid: formatDate(p.paid_at), from: formatDate(p.period_start), to: formatDate(p.period_end) })}</span>
                  <span className="tabular-nums text-ink">{money(p.amount)}</span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </Modal>
  );
};

import React, { useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { useTranslation } from 'react-i18next';
import { Banknote, Calculator, ClipboardList, Plus, Undo2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { db, useAuthStore, useSettingsStore } from '@pulse/core-logic';
import { Badge, Button, IconButton, Page, Panel, SkeletonRows, StatStrip, type Stat } from '../../components/ui';
import { formatDate, formatNumber, formatTime, money, toDateInput } from '../../lib/format';
import type { ScreenProps } from '../../lib/navigation';
import { useBarcodeScanner } from '../../hooks/useBarcodeScanner';
import { ShiftModal } from '../pos/ShiftModal';
import { CalculatorModal } from './CalculatorModal';
import { saleState } from '../reports/data';
import { loadHome } from './homeData';
import { SalesByHour } from './SalesByHour';
import { usePeopleNames } from './shiftReport';

export const QuickActionsDashboard: React.FC<ScreenProps> = ({ onNavigate }) => {
  const { t } = useTranslation('cash');
  const nameOf = usePeopleNames();
  const { workspaceId, enableShifts, blindClose } = useSettingsStore();
  const can = useAuthStore((s) => s.hasPermission);
  const seesMoney = can('reports.view');
  // The same rule as the sales screen, which every row here opens
  const seesSales = seesMoney || can('pos.sell');
  const canWorkShift = enableShifts && (can('pos.sell') || can('pos.open_drawer'));

  const [dialog, setDialog] = useState<'shift' | 'calculator' | null>(null);
  // "Today" and "older than 30 days" move on even when nothing is written
  const [minute, setMinute] = useState(0);
  useEffect(() => {
    const id = window.setInterval(() => setMinute((m) => m + 1), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const data = useLiveQuery(() => loadHome(workspaceId), [workspaceId, minute]);

  // A scan on this screen is a price check
  useBarcodeScanner({
    onScan: async (code, { blocked }) => {
      if (blocked) return;
      const product = await db.products.where('barcode').equals(code).filter((p) => !p._deleted).first();
      if (product) {
        toast(`${product.name}: ${money(product.sale_price)}`, { description: t('scan.stock', { value: formatNumber(product.stock_quantity, 3) }) });
      } else {
        toast.error(t('scan.unknown', { code }), {
          action: can('inventory.create') ? { label: t('scan.add'), onClick: () => onNavigate('inventory', { new: '1' }) } : undefined,
        });
      }
    },
  });

  const actions = (
    <>
      <IconButton icon={Calculator} label={t('calculator.title')} onClick={() => setDialog('calculator')} />
      {canWorkShift && <Button icon={Banknote} onClick={() => setDialog('shift')}>{t('shift.title')}</Button>}
      {seesMoney && <Button icon={ClipboardList} onClick={() => onNavigate('z-report')}>{t('z.title')}</Button>}
      {can('customers.edit') && <Button icon={UserPlus} onClick={() => onNavigate('customers', { new: '1' })}>{t('home.newCustomer')}</Button>}
      {can('pos.refund') && <Button icon={Undo2} onClick={() => onNavigate('sales')}>{t('home.refund')}</Button>}
      {can('pos.sell') && <Button icon={Plus} variant="primary" onClick={() => onNavigate('pos')}>{t('home.newSale')}</Button>}
    </>
  );

  const tasks: { key: string; text: string; action: string; run: () => void }[] = [];
  if (data) {
    const { attention: a, shift } = data;
    if (canWorkShift && !shift) tasks.push({ key: 'shift', text: t('home.noShift'), action: t('open.action'), run: () => setDialog('shift') });
    if (canWorkShift && shift && toDateInput(new Date(shift.start_time)) !== toDateInput()) {
      tasks.push({ key: 'oldShift', text: t('home.oldShift', { date: formatDate(shift.start_time) }), action: t('shift.close'), run: () => setDialog('shift') });
    }
    if (a.lowStock && can('inventory.view')) {
      tasks.push({ key: 'low', text: t('home.lowStock', { count: a.lowStock }), action: t('home.show'), run: () => onNavigate('inventory', { filter: 'low' }) });
    }
    if (a.expiring && can('inventory.view')) {
      tasks.push({ key: 'expiry', text: t('home.expiring', { count: a.expiring }), action: t('home.show'), run: () => onNavigate('batch-tracking') });
    }
    if (a.oldLayaways.length && can('pos.sell')) {
      const only = a.oldLayaways.length === 1 ? a.oldLayaways[0] : undefined;
      tasks.push({ key: 'layaway', text: t('home.oldLayaway', { count: a.oldLayaways.length }), action: t('home.show'), run: () => onNavigate('layaway', only ? { id: only } : undefined) });
    }
    if (a.duePurchaseOrders.length && can('suppliers.orders')) {
      const only = a.duePurchaseOrders.length === 1 ? a.duePurchaseOrders[0] : undefined;
      tasks.push({ key: 'orders', text: t('home.dueOrders', { count: a.duePurchaseOrders.length }), action: t('home.show'), run: () => onNavigate('purchase-orders', only ? { id: only } : undefined) });
    }
  }

  const stats: Stat[] = [];
  if (data && seesMoney) {
    stats.push(
      { label: t('home.salesToday'), value: money(data.today.sales), hint: t('home.yesterday', { amount: money(data.yesterday) }) },
      { label: t('stats.count'), value: formatNumber(data.today.salesCount) },
      { label: t('stats.average'), value: money(data.today.averageSale) },
    );
    if (enableShifts && data.shift && data.cashInDrawer !== null) {
      stats.push(blindClose
        ? { label: t('home.inDrawer'), value: '–', hint: t('home.countedAtClose') }
        : { label: t('home.inDrawer'), value: money(data.cashInDrawer), hint: canWorkShift ? t('home.drawerHint') : undefined, onClick: canWorkShift ? () => setDialog('shift') : undefined });
    }
  }

  const today = toDateInput();

  return (
    <Page title={t('home.title')} subtitle={formatDate(new Date())} actions={actions}>
      {!data ? <SkeletonRows /> : (
        <>
          {stats.length > 0 && <StatStrip stats={stats} />}
          <div className="grid items-start gap-4 lg:grid-cols-5">
            <div className={`space-y-4 ${seesSales ? 'lg:col-span-3' : 'lg:col-span-5'}`}>
              <Panel title={t('home.attention')} flush>
                {tasks.length === 0 ? (
                  <p className="px-4 py-4 text-sm text-ink-muted">{t('home.allClear')}</p>
                ) : (
                  <ul className="divide-y divide-line">
                    {tasks.map((task) => (
                      <li key={task.key} className="flex min-h-14 items-center justify-between gap-4 px-4 py-2">
                        <span className="text-sm text-ink">{task.text}</span>
                        <Button size="sm" onClick={task.run} aria-label={`${task.action}: ${task.text}`}>{task.action}</Button>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>
              {seesMoney && <SalesByHour hours={data.hours} />}
            </div>

            {seesSales && <Panel
              title={t('home.recent')}
              flush
              className="lg:col-span-2"
              actions={<Button size="sm" variant="ghost" onClick={() => onNavigate('sales')}>{t('home.allSales')}</Button>}
            >
              {data.recent.length === 0 ? (
                <p className="px-4 py-4 text-sm text-ink-muted">{t('home.noSalesEver')}</p>
              ) : (
                <ul className="divide-y divide-line">
                  {data.recent.map((sale) => {
                    const created = sale.created_at ?? '';
                    const sameDay = toDateInput(new Date(created)) === today;
                    const state = saleState(sale);
                    return (
                      <li key={sale.id}>
                        <button
                          type="button"
                          onClick={() => onNavigate('sales', { id: sale.id })}
                          className="flex min-h-14 w-full items-center justify-between gap-4 px-4 py-2 text-left text-sm transition-colors hover:bg-surface-sunken focus-visible:outline-offset-[-2px]"
                        >
                          <span className="min-w-0">
                            <span className="block truncate font-medium tabular-nums text-ink">
                              {sale.receipt_number ? t('home.receipt', { number: sale.receipt_number }) : t('home.noNumber')}
                            </span>
                            <span className="block truncate text-ink-muted">
                              {sameDay ? formatTime(created) : `${formatDate(created)} ${formatTime(created)}`}, {nameOf(sale.user_id)}
                            </span>
                          </span>
                          <span className="flex shrink-0 flex-col items-end gap-0.5">
                            <span className={`font-medium tabular-nums ${state === 'void' ? 'text-ink-faint line-through' : 'text-ink'}`}>{money(sale.total_amount)}</span>
                            {state !== 'completed' && <Badge tone={state === 'void' ? 'bad' : 'warn'}>{t(`home.state.${state}`)}</Badge>}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>}
          </div>
        </>
      )}
      <ShiftModal isOpen={dialog === 'shift'} onClose={() => setDialog(null)} />
      {dialog === 'calculator' && <CalculatorModal onClose={() => setDialog(null)} />}
    </Page>
  );
};

export default QuickActionsDashboard;

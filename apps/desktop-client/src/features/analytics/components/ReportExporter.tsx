import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { toast } from 'sonner';
import { FileSpreadsheet, FileText } from 'lucide-react';
import { db, roundMoney, useSettingsStore } from '@pulse/core-logic';
import { Button } from '../../../components/ui';
import { useBusiness } from '../../../hooks/useBusiness';
import { formatDate, formatDateTime, formatNumber, formatPercent, money, toDateInput } from '../../../lib/format';
import { methodLabel, itemsSummary } from '../../sales/labels';
import { lineTotal, loadPeriod, productRows, saleNumber, saleState, sellerRows, TENDERS } from '../../reports/data';
import { savePdf, type PdfBlock } from '../../reports/pdf';
import { dayCount, type Range } from '../../reports/period';
import { rangeLabel, useStaffNames } from '../../reports/shared';

/** Sales listed in a PDF; the Excel file has them all */
const PDF_SALES = 1000;

export const ReportExporter: React.FC<{ range: Range; fallbackRate: number }> = ({ range, fallbackRate }) => {
  const { t } = useTranslation('reports');
  const workspaceId = useSettingsStore((s) => s.workspaceId);
  const business = useBusiness();
  const names = useStaffNames();
  const [busy, setBusy] = useState<'excel' | 'pdf' | null>(null);

  const fileName = (extension: string) =>
    `pulse-report-${toDateInput(range.from)}${dayCount(range) > 1 ? `_${toDateInput(range.to)}` : ''}.${extension}`;

  /** The same loaders and sums as the screen, so the numbers cannot differ */
  const collect = async () => {
    const data = await loadPeriod(workspaceId, range);
    const customers = await db.customers.bulkGet([...new Set(data.sales.flatMap((s) => (s.customer_id ? [s.customer_id] : [])))]);
    const customer = new Map(customers.flatMap((c) => (c ? [[c.id, c.name] as const] : [])));
    const { summary } = data;
    return {
      data,
      summary: [
        [t('analytics.netSales'), summary.net],
        [t('trend.sales'), summary.sales],
        [t('analytics.refunds'), summary.refunds],
        [t('analytics.discounts'), summary.discounts],
        [t('export.vat'), summary.tax],
        [t('analytics.averageSale'), summary.averageSale],
      ] as [string, number][],
      count: summary.salesCount,
      methods: TENDERS.flatMap((m) => (summary.byMethod[m] ? [[t(`method.${m}`), summary.byMethod[m] ?? 0] as [string, number]] : [])),
      products: productRows(data, fallbackRate).sort((a, b) => b.revenue - a.revenue),
      sellers: sellerRows(data).map((r) => ({ ...r, name: names.get(r.id) ?? t('team.unknown') })),
      sales: [...data.sales]
        .sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))
        .map((s) => ({
          number: saleNumber(s),
          time: formatDateTime(s.created_at),
          customer: s.customer_id ? customer.get(s.customer_id) ?? '' : '',
          seller: names.get(s.user_id ?? '') ?? '',
          items: itemsSummary(s.items),
          payment: methodLabel(s, t),
          amount: s.total_amount,
          refunded: s.refunded_amount ?? 0,
          status: t(`state.${saleState(s)}`),
        })),
    };
  };

  const run = async (kind: 'excel' | 'pdf') => {
    setBusy(kind);
    try {
      const report = await collect();
      if (kind === 'excel') await writeExcel(report);
      else await writePdf(report);
      toast.success(t('export.done', { file: fileName(kind === 'excel' ? 'xlsx' : 'pdf') }));
    } catch (error) {
      console.error('Export failed:', error);
      toast.error(t('export.failed'));
    } finally {
      setBusy(null);
    }
  };

  const writeExcel = async (report: Awaited<ReturnType<typeof collect>>) => {
    const XLSX = await import('xlsx');
    const book = XLSX.utils.book_new();
    const sheet = (name: string, rows: (string | number)[][], widths: number[]) => {
      const ws = XLSX.utils.aoa_to_sheet(rows);
      ws['!cols'] = widths.map((wch) => ({ wch }));
      XLSX.utils.book_append_sheet(book, ws, name.slice(0, 31));
    };
    sheet(t('export.summary'), [
      [business.business_name ?? 'Pulse'],
      [t('export.period'), rangeLabel(range)],
      [t('export.created'), formatDateTime(new Date())],
      [],
      [t('analytics.transactions'), report.count],
      ...report.summary.map(([label, value]) => [`${label} (EUR)`, value]),
      [],
      [t('payments.title'), 'EUR'],
      ...report.methods,
    ], [34, 24]);
    sheet(t('export.sales'), [
      [t('sales.number'), t('sales.time'), t('sales.customer'), t('sales.seller'), t('sales.items'), t('sales.payment'), `${t('sales.amount')} (EUR)`, `${t('sales.refunded')} (EUR)`, t('sales.status')],
      ...report.sales.map((s) => [s.number, s.time, s.customer, s.seller, s.items, s.payment, s.amount, s.refunded, s.status]),
    ], [10, 20, 20, 18, 50, 18, 14, 14, 16]);
    sheet(t('export.lines'), [
      [t('sales.number'), t('sale.product'), t('sale.quantity'), `${t('sale.price')} (EUR)`, `${t('sale.discount')} (EUR)`, `${t('sale.lineTotal')} (EUR)`],
      ...report.data.sales.flatMap((s) => s.items.map((i) => [saleNumber(s), i.product_name_snapshot, i.quantity, i.price_snapshot, i.discount ?? 0, lineTotal(i)])),
    ], [10, 34, 10, 16, 16, 14]);
    sheet(t('export.refundsSheet'), [
      [t('export.refundNumber'), t('sales.time'), t('sales.number'), `${t('sales.amount')} (EUR)`],
      ...report.data.returns.map((r) => {
        const sale = report.data.originalSales.get(r.original_sale_id);
        return [r.return_number, formatDateTime(r.created_at), sale ? saleNumber(sale) : '', r.total_refund];
      }),
    ], [16, 20, 14, 14]);
    sheet(t('export.products'), [
      [t('products.product'), t('products.quantity'), `${t('products.revenue')} (EUR)`, `${t('margin.revenue')} (EUR)`, `${t('products.cost')} (EUR)`, `${t('products.profit')} (EUR)`, `${t('products.margin')} %`],
      ...report.products.map((p) => [
        p.name, p.quantity, p.revenue, p.netRevenue,
        p.missingCost ? '' : p.cost, p.missingCost ? '' : p.profit, p.margin === null ? '' : roundMoney(p.margin),
      ]),
    ], [30, 10, 16, 18, 14, 14, 10]);
    sheet(t('team.title'), [
      [t('team.seller'), t('analytics.transactions'), `${t('analytics.netSales')} (EUR)`, `${t('analytics.averageSale')} (EUR)`],
      ...report.sellers.map((s) => [s.name, s.count, s.revenue, s.average]),
    ], [24, 12, 16, 16]);
    XLSX.writeFile(book, fileName('xlsx'));
  };

  const writePdf = async (report: Awaited<ReturnType<typeof collect>>) => {
    const blocks: PdfBlock[] = [
      { kind: 'title', text: `${business.business_name ?? 'Pulse'}, ${t('export.title')}` },
      { kind: 'text', text: `${t('export.period')}: ${rangeLabel(range)}` },
      { kind: 'text', text: `${t('export.created')}: ${formatDate(new Date())}` },
      { kind: 'heading', text: t('export.summary') },
      {
        kind: 'table', widths: [0.6, 0.4], right: [1], head: ['', ''],
        rows: [[t('analytics.transactions'), formatNumber(report.count)], ...report.summary.map(([label, value]) => [label, money(value)])],
      },
      { kind: 'heading', text: t('payments.title') },
      { kind: 'table', widths: [0.6, 0.4], right: [1], head: [t('sales.payment'), t('sales.amount')], rows: report.methods.map(([label, value]) => [label, money(value)]) },
      { kind: 'heading', text: t('export.products') },
      {
        kind: 'table', widths: [0.4, 0.14, 0.16, 0.16, 0.14], right: [1, 2, 3, 4],
        head: [t('products.product'), t('products.quantity'), t('products.revenue'), t('products.profit'), t('products.margin')],
        rows: report.products.map((p) => [p.name, formatNumber(p.quantity, 3), money(p.revenue), p.missingCost ? '–' : money(p.profit), p.margin === null ? '–' : formatPercent(p.margin)]),
      },
      { kind: 'heading', text: report.sales.length > PDF_SALES ? t('export.salesCut', { shown: PDF_SALES, total: report.sales.length }) : t('export.sales') },
      {
        kind: 'table', widths: [0.11, 0.22, 0.19, 0.18, 0.13, 0.17], right: [4],
        head: [t('sales.number'), t('sales.time'), t('sales.seller'), t('sales.payment'), t('sales.amount'), t('sales.status')],
        // Every page is drawn as a picture: thousands of rows would freeze the app
        rows: report.sales.slice(0, PDF_SALES).map((s) => [s.number, s.time, s.seller, s.payment, money(s.amount), s.status]),
      },
    ];
    await savePdf(fileName('pdf'), blocks);
  };

  return (
    <>
      <Button icon={FileSpreadsheet} loading={busy === 'excel'} disabled={busy !== null} onClick={() => run('excel')}>{t('export.excel')}</Button>
      <Button icon={FileText} loading={busy === 'pdf'} disabled={busy !== null} onClick={() => run('pdf')}>{t('export.pdf')}</Button>
    </>
  );
};

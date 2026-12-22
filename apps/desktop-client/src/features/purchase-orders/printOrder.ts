import type { TFunction } from 'i18next';
import {
  splitOrderNotes, type LocalPurchaseOrder, type LocalPurchaseOrderItem, type LocalSupplier, type WorkspaceSettings,
} from '@pulse/core-logic';
import { toast } from 'sonner';
import { formatDate, formatNumber, money } from '../../lib/format';
import { escapeHtml, printPage } from '../../lib/print';
import { unitMoney } from './catalog';

const CSS = `
h1 { font-size: 20px; margin: 0 0 2px; }
.top { display: flex; justify-content: space-between; gap: 24px; margin-bottom: 18px; line-height: 1.5; }
.top .right { text-align: right; }
table { width: 100%; border-collapse: collapse; }
th, td { padding: 6px 8px; border-bottom: 1px solid #ccc; text-align: left; vertical-align: top; }
th { border-bottom: 1px solid #000; }
.num { text-align: right; white-space: nowrap; }
.totals { width: 280px; margin-left: auto; margin-top: 10px; }
.totals td { border: 0; padding: 3px 8px; }
.totals tr:last-child td { border-top: 1px solid #000; font-weight: 700; font-size: 14px; }
.note { margin-top: 18px; white-space: pre-wrap; }
`;

export interface PrintableOrder {
  po: LocalPurchaseOrder;
  items: LocalPurchaseOrderItem[];
  supplier: LocalSupplier | undefined;
  /** The supplier's own code per product id */
  codes: Map<string, string>;
  shop: Partial<WorkspaceSettings>;
}

export function orderHtml({ po, items, supplier, codes, shop }: PrintableOrder, t: TFunction): string {
  const block = (lines: Array<string | undefined>) => lines.filter((l): l is string => Boolean(l)).map((l) => `<div>${escapeHtml(l)}</div>`).join('');
  const note = splitOrderNotes(po.notes).order;
  const withCodes = items.some((i) => codes.get(i.product_id));
  const total = (label: string, value: number) => `<tr><td>${escapeHtml(label)}</td><td class="num">${escapeHtml(money(value))}</td></tr>`;

  return `
<div class="top">
  <div><strong>${escapeHtml(shop.business_name ?? '')}</strong>${block([shop.address, shop.phone, shop.vat_number && `${t('print.vatNumber')}: ${shop.vat_number}`])}</div>
  <div class="right"><h1>${escapeHtml(t('print.title', { number: po.po_number }))}</h1>${block([
    `${t('columns.ordered')}: ${formatDate(po.order_date)}`,
    po.expected_delivery_date ? `${t('columns.expected')}: ${formatDate(po.expected_delivery_date)}` : undefined,
  ])}</div>
</div>
<div class="top"><div><div>${escapeHtml(t('print.to'))}</div><strong>${escapeHtml(supplier?.name ?? '')}</strong>${block([supplier?.contact_person, supplier?.address, supplier?.phone, supplier?.email])}</div></div>
<table>
  <thead><tr>
    <th>${escapeHtml(t('columns.product'))}</th>
    ${withCodes ? `<th>${escapeHtml(t('columns.supplierCode'))}</th>` : ''}
    <th class="num">${escapeHtml(t('columns.quantity'))}</th>
    <th class="num">${escapeHtml(t('columns.unitCostNet'))}</th>
    <th class="num">${escapeHtml(t('columns.total'))}</th>
  </tr></thead>
  <tbody>${items.map((i) => `<tr>
    <td>${escapeHtml(i.product_name)}</td>
    ${withCodes ? `<td>${escapeHtml(codes.get(i.product_id) ?? '')}</td>` : ''}
    <td class="num">${escapeHtml(formatNumber(i.quantity_ordered, 3))}</td>
    <td class="num">${escapeHtml(unitMoney(i.unit_cost))}</td>
    <td class="num">${escapeHtml(money(i.total_cost))}</td>
  </tr>`).join('')}</tbody>
</table>
<table class="totals">${total(t('totals.subtotal'), po.subtotal)}${total(t('totals.tax'), po.tax)}${total(t('totals.shipping'), po.shipping)}${total(t('totals.total'), po.total)}</table>
${note ? `<div class="note">${escapeHtml(note)}</div>` : ''}`;
}

export async function printOrder(order: PrintableOrder, t: TFunction) {
  const result = await printPage({ title: t('print.title', { number: order.po.po_number }), paper: 'A4', css: CSS, html: orderHtml(order, t) });
  if (!result.ok && !result.cancelled) toast.error(result.message);
}

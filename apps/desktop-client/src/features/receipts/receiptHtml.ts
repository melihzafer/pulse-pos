/**
 * The one receipt layout. The designer preview, the printer and the PDF all show what
 * this returns. It only formats what it is given: a missing shop detail is left out.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { QRCodeSVG } from 'qrcode.react';
import JsBarcode from 'jsbarcode';
import type { TFunction } from 'i18next';
import { eurToBgn, formatMoney, LOYALTY, roundMoney, salePayments, sumMoney, type Customer, type LocalSale, type SaleItem } from '@pulse/core-logic';
import { formatDate, formatDateTime, formatNumber, formatTime, money } from '../../lib/format';
import type { ReceiptComponent, ReceiptField, ReceiptTemplate } from './types';

export interface ReceiptShop {
  name?: string;
  address?: string;
  phone?: string;
  vatNumber?: string;
  header?: string;
  footer?: string;
}

export interface ReceiptSale {
  sale: LocalSale;
  items: SaleItem[];
  cashierName?: string;
  customer?: Customer;
  promotionNames: string[];
}

export interface ReceiptOptions {
  /** Bound to the receipts namespace in the language to print */
  t: TFunction;
  dualCurrency: boolean;
  /** Marks a reprint */
  copy?: boolean;
}

/** Printable width in CSS pixels: 72 mm on 80 mm paper, 48 mm on 58 mm paper */
export const PAPER = {
  '58mm': { widthMm: 58, cssWidth: 182 },
  '80mm': { widthMm: 80, cssWidth: 272 },
} as const;

export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

export const receiptCss = (paperWidth: ReceiptTemplate['paperWidth']) => `
.receipt { width: ${PAPER[paperWidth].cssWidth}px; margin: 0 auto; padding: 6px 2px 10px; box-sizing: border-box; background: #fff; color: #000;
  font-family: Consolas, 'Courier New', monospace; font-size: 12px; font-weight: 400; font-style: normal; line-height: 1.35; letter-spacing: 0; text-align: left; }
.receipt div { box-sizing: border-box; overflow-wrap: anywhere; }
.receipt .part { padding: 1px 0; white-space: pre-wrap; }
.receipt .row { display: flex; justify-content: space-between; gap: 8px; white-space: normal; }
.receipt .row > span:last-child { white-space: nowrap; text-align: right; }
.receipt .sub { padding-left: 8px; font-size: 11px; }
.receipt .total { font-size: ${paperWidth === '58mm' ? 15 : 17}px; font-weight: 700; padding: 3px 0; }
.receipt .rule { border-top: 1px dashed #000; margin: 4px 0; }
.receipt .copy { border: 1px solid #000; text-align: center; font-weight: 700; margin-bottom: 4px; }
.receipt img { display: inline-block; max-width: 70%; max-height: 96px; filter: grayscale(1); }
.receipt svg { display: inline-block; max-width: 100%; }
`;

/** A complete document for the printer window. Nothing in it may run or load from outside. */
export const buildDocument = (title: string, body: string, css: string) => `<!DOCTYPE html>
<html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:">
<title>${escapeHtml(title)}</title>
<style>html, body { margin: 0; padding: 0; background: #fff; color: #000; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
@page { margin: 0; }
${css}</style></head><body>${body}</body></html>`;

export const receiptNumberOf = (sale: LocalSale) => sale.receipt_number ?? sale.id.slice(0, 8).toUpperCase();

const row = (label: string, value: string, className = '') =>
  `<div class="row ${className}"><span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span></div>`;

function figures({ sale, items, customer }: ReceiptSale) {
  const gross = sumMoney(items.map((i) => roundMoney(i.price_snapshot * i.quantity)));
  const discount = sumMoney(items.map((i) => i.discount ?? 0));
  const giftCards = sumMoney(items.filter((i) => i.gift_card_number).map((i) => i.price_snapshot * i.quantity));
  // A free sale has nothing to list: no "Cash 0,00"
  const payments = salePayments(sale).filter((p) => p.amount !== 0);
  return {
    gross,
    discount,
    payments,
    points: customer ? Math.floor(roundMoney(sale.total_amount - giftCards) / LOYALTY.spendPerPoint) : 0,
  };
}

export function renderReceipt(template: ReceiptTemplate, data: ReceiptSale, shop: ReceiptShop, { t, dualCurrency, copy }: ReceiptOptions): string {
  const { sale, items, customer, cashierName } = data;
  const { gross, discount, payments, points } = figures(data);
  const labelled = (key: string, value: string) => `${t(`paper.${key}`)}: ${value}`;
  const bgn = (amount: number) => formatMoney(eurToBgn(amount), 'BGN');
  const taxLabel = sale.tax_rate === undefined ? t('paper.vatIncluded') : t('paper.vatIncludedRate', { rate: formatNumber(sale.tax_rate, 2) });
  const methodLabel = (method: string) => t(`paper.method.${method}`);
  const paymentRows = () => [
    ...payments.map((p) => row(p.reference ? `${methodLabel(p.method)} **${p.reference.slice(-4)}` : methodLabel(p.method), money(p.amount))),
    sale.cash_tendered === undefined ? '' : row(t('paper.tendered'), money(sale.cash_tendered)),
    sale.change_given === undefined ? '' : row(t('paper.change'), money(sale.change_given)),
  ].join('');

  const fields: Record<ReceiptField, () => string | undefined> = {
    store_name: () => shop.name,
    receipt_header: () => shop.header,
    store_address: () => shop.address,
    store_phone: () => shop.phone && labelled('phone', shop.phone),
    vat_number: () => shop.vatNumber && labelled('vatNumber', shop.vatNumber),
    receipt_footer: () => shop.footer,
    receipt_number: () => labelled('receipt', receiptNumberOf(sale)),
    date: () => formatDate(sale.created_at),
    time: () => formatTime(sale.created_at),
    date_time: () => formatDateTime(sale.created_at),
    cashier: () => cashierName && labelled('cashier', cashierName),
    customer_name: () => customer && labelled('customer', customer.name),
    customer_phone: () => customer?.phone,
    customer_email: () => customer?.email,
    loyalty_points: () => (points > 0 ? labelled('points', formatNumber(points)) : undefined),
    customer_tier: () => customer && labelled('tier', t(`paper.tiers.${customer.tier ?? 'bronze'}`)),
    subtotal: () => labelled('subtotal', money(gross)),
    discount_total: () => (discount > 0 ? labelled('discount', `-${money(discount)}`) : undefined),
    tax_total: () => (sale.tax_amount === undefined ? undefined : `${taxLabel}: ${money(sale.tax_amount)}`),
    total: () => labelled('total', money(sale.total_amount)),
    payment_method: () => (payments.length ? labelled('payment', payments.map((p) => methodLabel(p.method)).join(', ')) : undefined),
    amount_tendered: () => (sale.cash_tendered === undefined ? undefined : labelled('tendered', money(sale.cash_tendered))),
    change: () => (sale.change_given === undefined ? undefined : labelled('change', money(sale.change_given))),
    promo_message: () => data.promotionNames.join('\n'),
  };

  const shown = (component: ReceiptComponent) => {
    switch (component.showIf) {
      case 'has_customer': return Boolean(customer);
      case 'has_discount': return discount > 0;
      case 'has_promo': return data.promotionNames.length > 0;
      case 'is_cash': return payments.some((p) => p.method === 'cash');
      case 'is_card': return payments.some((p) => p.method === 'card');
      default: return true;
    }
  };

  const styleOf = (c: ReceiptComponent) => {
    const size = { small: 11, normal: 12, large: 16, xlarge: 20 }[c.fontSize ?? 'normal'];
    return `text-align:${c.alignment ?? 'left'};font-size:${size}px;`
      + `${c.bold ? 'font-weight:700;' : ''}${c.italic ? 'font-style:italic;' : ''}${c.underline ? 'text-decoration:underline;' : ''}`;
  };
  const block = (c: ReceiptComponent, inner: string) => `<div class="part" style="${styleOf(c)}">${inner}</div>`;

  const render = (c: ReceiptComponent): string => {
    switch (c.type) {
      case 'text':
        return c.content ? block(c, escapeHtml(c.content)) : '';
      case 'field': {
        const value = c.field && fields[c.field]?.();
        return value ? block(c, escapeHtml(value)) : '';
      }
      case 'logo':
        return c.content?.startsWith('data:image/') ? block(c, `<img src="${escapeHtml(c.content)}" alt="">`) : '';
      case 'items':
        return items.map((i) => {
          const line = roundMoney(i.price_snapshot * i.quantity);
          return `<div>${escapeHtml(i.product_name_snapshot)}</div>`
            + row(`${formatNumber(i.quantity, 3)} x ${money(i.price_snapshot)}`, money(line), 'sub')
            + (i.discount ? row(t('paper.discount'), `-${money(i.discount)}`, 'sub') : '');
        }).join('');
      case 'totals':
        return (discount > 0 ? row(t('paper.subtotal'), money(gross)) + row(t('paper.discount'), `-${money(discount)}`) : '')
          + row(t('paper.total'), money(sale.total_amount), 'total')
          + (dualCurrency ? row(t('paper.inBgn'), bgn(sale.total_amount)) : '')
          + (sale.tax_amount === undefined ? '' : row(taxLabel, money(sale.tax_amount)))
          + (sale.refunded_amount ? row(t('paper.refunded'), money(sale.refunded_amount)) : '');
      case 'payments':
        return paymentRows();
      case 'divider':
        return '<div class="rule"></div>';
      case 'spacer':
        return `<div style="height:${Math.min(80, Math.max(2, c.height ?? 10))}px"></div>`;
      case 'barcode':
        return block(c, barcodeSvg(receiptNumberOf(sale), 34) + `<div style="font-size:11px">${escapeHtml(receiptNumberOf(sale))}</div>`);
      case 'qrcode':
        return block(c, renderToStaticMarkup(createElement(QRCodeSVG, { value: receiptNumberOf(sale), size: 84, level: 'M' })));
      default:
        return '';
    }
  };

  const banner = [
    copy ? t('paper.copy') : '',
    sale.status === 'void' ? t('paper.voided') : '',
  ].filter(Boolean).map((text) => `<div class="copy">${escapeHtml(text)}</div>`).join('');

  return `<div class="receipt">${banner}${template.components.filter(shown).map(render).join('')}</div>`;
}

/** Bars only, so the digits under them can be set in the label or receipt font. */
export function barcodeSvg(value: string, height: number, format: 'CODE128' | 'EAN13' = 'CODE128'): string {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  let valid = false;
  try {
    JsBarcode(svg, value, { format, width: 1.4, height, displayValue: false, margin: 0, valid: (ok) => { valid = ok; } });
  } catch {
    valid = false; // characters the symbology cannot carry, such as Cyrillic
  }
  return valid ? svg.outerHTML : '';
}

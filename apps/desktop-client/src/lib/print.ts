/** Printing. The receipts feature owns this file; other screens only call it. */
import { db, useSettingsStore } from '@pulse/core-logic';
import i18n from '../i18n';
import { formatDateTime, money } from './format';
import { buildDocument, escapeHtml, PAPER, receiptCss, receiptNumberOf, renderReceipt, type ReceiptSale } from '../features/receipts/receiptHtml';
import { loadShop, saleDetails } from '../features/receipts/receiptData';
import { activeTemplate } from '../features/receipts/templates';
import type { ReceiptTemplate } from '../features/receipts/types';
import type { PrintJob, PrintResponse } from '../../electron/printer';

export { escapeHtml };

export type PrintResult =
  | { ok: true }
  /** cancelled: the person closed the print window. Say nothing. Otherwise show `message`. */
  | { ok: false; cancelled?: boolean; message: string };

const texts = () => i18n.getFixedT(i18n.language, 'receipts');
const template = () => activeTemplate(texts()('designer.defaultName'));

const failure = (code: string): PrintResult => ({ ok: false, cancelled: code === 'CANCELLED', message: texts()(`errors.${code}`) });

/** Where receipts go, as set up on this computer */
function destination(): Pick<PrintJob, 'mode' | 'ip' | 'port'> {
  const { mode, ip, port, autoPrint } = useSettingsStore.getState().printer;
  if (mode === 'network') return { mode: 'network', ip, port };
  return { mode: autoPrint ? 'silent' : 'dialog' };
}

async function run(method: 'send' | 'savePdf', job: () => Promise<PrintJob | null>): Promise<PrintResult> {
  const api = window.electronAPI?.print;
  if (!api) return failure('NO_APP');
  try {
    const built = await job();
    if (!built) return failure('NO_SALE');
    const response: PrintResponse = await api[method](built);
    return response.ok ? { ok: true } : failure(response.code);
  } catch (error) {
    console.error('Printing failed:', error);
    return failure('FAILED');
  }
}

function receiptJob(design: ReceiptTemplate, title: string, body: string): PrintJob {
  const paper = PAPER[design.paperWidth];
  return { ...destination(), title, html: buildDocument(title, body, receiptCss(design.paperWidth)), paper: { kind: 'receipt', ...paper } };
}

async function saleJob(design: ReceiptTemplate, data: ReceiptSale, copy?: boolean): Promise<PrintJob> {
  const { workspaceId, enableDualCurrencyDisplay } = useSettingsStore.getState();
  const t = texts();
  const body = renderReceipt(design, data, await loadShop(data.sale.workspace_id || workspaceId), { t, dualCurrency: enableDualCurrencyDisplay, copy });
  return receiptJob(design, `${t('paper.receipt')} ${receiptNumberOf(data.sale)}`, body);
}

async function storedSaleJob(saleId: string, copy?: boolean): Promise<PrintJob | null> {
  const sale = await db.sales.get(saleId);
  return sale ? saleJob(template(), await saleDetails(sale), copy) : null;
}

/** Prints a stored sale with the shop's own receipt design. `copy` marks a reprint. */
export async function printReceipt(saleId: string, options: { copy?: boolean } = {}): Promise<PrintResult> {
  return run('send', () => storedSaleJob(saleId, options.copy));
}

/** Saves the receipt of a stored sale as a PDF. */
export async function saveReceiptPdf(saleId: string): Promise<PrintResult> {
  return run('savePdf', () => storedSaleJob(saleId));
}

/** Prints a design that may not be saved yet, for the designer's test print. */
export async function printDesign(design: ReceiptTemplate, data: ReceiptSale): Promise<PrintResult> {
  return run('send', () => saleJob(design, data));
}

/** Prints a prepared page, such as the end-of-day report or labels. `html` is the body; `css` is added to it. */
export async function printPage({ title, html, css = '', paper }: { title: string; html: string; css?: string; paper: 'receipt' | 'A4' | { widthMm: number; heightMm: number } }): Promise<PrintResult> {
  return run('send', async () => {
    if (paper === 'receipt') {
      const design = template();
      return receiptJob(design, title, `<div class="receipt">${html}</div><style>${css}</style>`);
    }
    // Reports and labels go to a printer installed in Windows: a receipt printer on the network cannot take them
    return {
      mode: 'dialog',
      title,
      html: buildDocument(title, html, `${paper === 'A4' ? '@page { margin: 10mm; }\n' : ''}body { font-family: 'Segoe UI', Arial, sans-serif; font-size: 12px; }\n${css}`),
      paper: paper === 'A4' ? { kind: 'A4' } : { kind: 'label', ...paper },
    };
  });
}

/** Prints a short page to check the printer and the letters it has to show. */
export async function testPrinter(): Promise<PrintResult> {
  return run('send', async () => {
    const t = texts();
    const design = template();
    const shop = await loadShop(useSettingsStore.getState().workspaceId);
    const lines = [shop.name, t('test.title'), formatDateTime(new Date()), 'ÇĞİÖŞÜ çğıöşü', 'АБВГДЖЯ абвгджя', money(1234.56)];
    const body = `<div class="receipt" style="text-align:center">${lines.filter((l): l is string => Boolean(l)).map((l) => `<div>${escapeHtml(l)}</div>`).join('')}<div class="rule"></div><div>${escapeHtml(t('test.width', { width: design.paperWidth }))}</div></div>`;
    return receiptJob(design, t('test.title'), body);
  });
}

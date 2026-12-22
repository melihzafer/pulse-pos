/** Printing. The receipts feature owns this file; other screens only call it. */
export type PrintResult =
  | { ok: true }
  /** cancelled: the person closed the print window. Say nothing. Otherwise show `message`. */
  | { ok: false; cancelled?: boolean; message: string };

/** Prints a stored sale with the shop's own receipt design. `copy` marks a reprint. */
export async function printReceipt(_saleId: string, _options: { copy?: boolean } = {}): Promise<PrintResult> {
  return { ok: false, message: 'Printing is not ready' };
}

/** Saves the receipt of a stored sale as a PDF. */
export async function saveReceiptPdf(_saleId: string): Promise<PrintResult> {
  return { ok: false, message: 'Printing is not ready' };
}

/** Prints a prepared page, such as the end-of-day report or labels. `html` is the body; `css` is added to it. */
export async function printPage(_page: { title: string; html: string; css?: string; paper: 'receipt' | 'A4' | { widthMm: number; heightMm: number } }): Promise<PrintResult> {
  return { ok: false, message: 'Printing is not ready' };
}

/** Escapes text that goes into printed HTML. */
export const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

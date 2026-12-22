import { toast } from 'sonner';
import { saveReceiptPdf } from '../lib/print';

/**
 * Kept for callers of the old PDF download. The receipt is read from the stored sale and
 * drawn with the shop's own design, so only `receiptNumber` (the sale id) is used.
 * New code calls saveReceiptPdf from lib/print and reports its result.
 */
export const downloadReceiptPDF = (data: { receiptNumber?: string }): void => {
  void saveReceiptPdf(data.receiptNumber ?? '').then((result) => {
    if (!result.ok && !result.cancelled) toast.error(result.message);
  });
};

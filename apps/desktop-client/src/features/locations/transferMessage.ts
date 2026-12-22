import type { TFunction } from 'i18next';
import { TransferError } from '@pulse/core-logic';

/** What to tell the person when a transfer step is refused */
export function transferMessage(error: unknown, t: TFunction): string {
  if (error instanceof TransferError) return t(`transfers.error.${error.code}`, { ns: 'settings', name: error.productName ?? '' });
  console.error('Transfer failed:', error);
  return t('saveFailed', { ns: 'settings' });
}

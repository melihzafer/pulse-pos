import { useEffect } from 'react';
import i18n from '../i18n';
import { confirm } from '../components/ui/confirm';

let dirty = false;

/** Call in a screen that keeps edits until Save. Leaving it then asks first. */
export function useUnsavedChanges(hasChanges: boolean) {
  useEffect(() => {
    dirty = hasChanges;
    return () => { dirty = false; };
  }, [hasChanges]);
}

/** True when the current screen can be left. Asks when there are unsaved changes. */
export async function mayLeave(): Promise<boolean> {
  if (!dirty) return true;
  return confirm({
    title: i18n.t('unsaved.title', { ns: 'nav' }),
    message: i18n.t('unsaved.message', { ns: 'nav' }),
    confirmLabel: i18n.t('unsaved.leave', { ns: 'nav' }),
    danger: true,
  });
}

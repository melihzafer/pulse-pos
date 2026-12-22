import { toast } from 'sonner';

type Kind = 'success' | 'error' | 'warning' | 'message';

/**
 * Register messages: one at a time per slot, at the bottom left so they cover neither the
 * search field nor Pay. A new id each time, because sonner can swallow a toast that
 * reuses the id of one that is still closing.
 */
function slot(name: string) {
  let id = '';
  let count = 0;
  const dismiss = () => { if (id) toast.dismiss(id); };
  const show = (kind: Kind, text: string, options: { action?: { label: string; onClick: () => void }; duration?: number } = {}) => {
    dismiss();
    id = `${name}-${++count}`;
    toast[kind](text, { ...options, id, position: 'bottom-left' });
  };
  return { show, dismiss };
}

export const feedback = slot('register-feedback');
export const undoMessage = slot('cart-undo');

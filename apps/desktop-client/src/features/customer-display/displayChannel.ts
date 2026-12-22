import { useCartStore, type CartItem } from '@pulse/core-logic';

const CHANNEL = 'customer-display';
/** How long the change stays on screen after a payment */
export const PAID_MS = 8000;

export interface DisplayLine {
  id: string;
  name: string;
  quantity: number;
  unitPrice: number;
  subtotal: number;
  discount: number;
  giftCard: boolean;
}

export interface Payment {
  total: number;
  change: number;
}

export type DisplayMessage =
  | { type: 'cart'; lines: DisplayLine[] }
  | ({ type: 'paid' } & Payment)
  /** A display that just opened asks for the current state */
  | { type: 'hello' };

export const openDisplayChannel = () => new BroadcastChannel(CHANNEL);

const toLine = (item: CartItem): DisplayLine => ({
  id: item.id,
  name: item.variant ? `${item.product.name} (${item.variant.name})` : item.product.name,
  quantity: item.quantity,
  unitPrice: item.priceOverride ?? item.product.sale_price,
  subtotal: item.subtotal,
  discount: item.discount ?? 0,
  giftCard: Boolean(item.giftCard),
});

let feed: BroadcastChannel | null = null;
let lastPaid: (Payment & { at: number }) | null = null;

const send = (message: DisplayMessage) => feed?.postMessage(message);
const sendCart = () => send({ type: 'cart', lines: useCartStore.getState().items.map(toLine) });

/**
 * Keeps the customer display up to date for as long as the app runs, also while the
 * cashier is on another screen. Safe to call more than once.
 */
export function startDisplayFeed(): void {
  if (feed) return;
  feed = openDisplayChannel();
  feed.onmessage = (event: MessageEvent<DisplayMessage>) => {
    if (event.data.type !== 'hello') return;
    sendCart();
    if (lastPaid && Date.now() - lastPaid.at < PAID_MS && useCartStore.getState().items.length === 0) {
      send({ type: 'paid', total: lastPaid.total, change: lastPaid.change });
    }
  };
  useCartStore.subscribe((state, previous) => {
    if (state.items !== previous.items) sendCart();
  });
}

export function announcePayment(payment: Payment): void {
  lastPaid = { ...payment, at: Date.now() };
  send({ type: 'paid', ...payment });
}

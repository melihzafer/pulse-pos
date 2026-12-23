import { create } from 'zustand';
import type { CartItem, Customer, ParkedSale, Product, ProductVariant } from '../types';
import { generateId } from '../utils';
import { roundMoney } from '../utils/money';
import { db } from '../database/dexieDb';
import { MarketService } from '../services/MarketService';
import { cartTotal } from '../services/pricing';
import { useSettingsStore } from './settingsStore';

const marketService = new MarketService();

export interface AddOptions {
  isPayItForward?: boolean;
  redeemedFromPifId?: string;
  priceOverride?: number;
  variant?: ProductVariant;
}

export interface AddResult {
  /** False when nothing was added because the stock is used up */
  added: boolean;
  /** Units in stock, when that stopped or capped the request */
  available?: number;
}

interface CartStore {
  items: CartItem[];
  customer: Customer | null;

  addToCart: (product: Product, quantity?: number, options?: AddOptions) => Promise<AddResult>;
  /** Puts a new gift card into the cart. It becomes valid when the sale is paid. */
  addGiftCard: (number: string, amount: number, name: string) => Promise<void>;
  removeFromCart: (cartItemId: string) => Promise<void>;
  /** Sets the quantity of a line; 0 removes it. Resolves with the quantity it really got. */
  updateQuantity: (cartItemId: string, quantity: number) => Promise<number>;
  clearCart: () => void;
  /** Puts lines back, for undo */
  setItems: (items: CartItem[]) => Promise<void>;
  setCustomer: (customer: Customer | null) => void;
  /** Sets the cart aside with its customer. Resolves to false when it is empty. */
  parkOrder: (note?: string, userId?: string) => Promise<boolean>;
  /**
   * Brings a parked cart back. A cart in progress is parked first, never lost. Resolves with
   * the names of products that were cut down because the stock was sold in the meantime.
   */
  restoreOrder: (parkedSale: ParkedSale) => Promise<string[]>;

  getTotal: () => number;
  /** Units in the cart. Weighed goods count as one. */
  getItemCount: () => number;
}

const variantKey = (item: CartItem) => `${item.product.id}/${item.variant?.id ?? ''}`;
const isPlain = (item: CartItem) =>
  !item.isPayItForward && !item.redeemedFromPifId && !item.giftCard && item.priceOverride === undefined;

export const useCartStore = create<CartStore>((set, get) => {
  /**
   * Changes run strictly one after another. Pricing reads the promotions from the
   * database, so two quick taps would otherwise both start from the same old cart
   * and one of them would be lost.
   */
  let queue: Promise<unknown> = Promise.resolve();
  const inOrder = <T>(job: () => Promise<T>): Promise<T> => {
    const run = queue.then(job);
    queue = run.catch(() => undefined);
    return run;
  };
  const reprice = async (items: CartItem[]) => set({ items: await marketService.applyPromotions(items) });

  /** Units that can still go into the cart; Infinity when stock is not limited */
  const roomFor = (line: Pick<CartItem, 'product' | 'variant'>, stock: number, exceptLine?: string) => {
    if (useSettingsStore.getState().allowOversell) return Infinity;
    const key = `${line.product.id}/${line.variant?.id ?? ''}`;
    const inCart = get().items
      .filter((i) => i.id !== exceptLine && variantKey(i) === key && !i.redeemedFromPifId)
      .reduce((sum, i) => sum + i.quantity, 0);
    return Math.max(0, roundQuantity(stock - inCart));
  };
  const stockOf = async (product: Product, variantId?: string) => {
    if (variantId) return (await db.product_variants.get(variantId))?.stock_quantity ?? 0;
    return (await db.products.get(product.id))?.stock_quantity ?? product.stock_quantity ?? 0;
  };

  return {
    items: [],
    customer: null,

    addToCart: (base, quantity = 1, options = {}) => inOrder(async () => {
      const { variant, isPayItForward, redeemedFromPifId, priceOverride } = options;
      if (isPayItForward) quantity = Math.max(1, Math.round(quantity)); // gifts are whole things
      const product: Product = variant
        ? { ...base, sale_price: variant.sale_price, cost_price: variant.cost_price, stock_quantity: variant.stock_quantity }
        : base;
      const line: CartItem = {
        id: generateId(), product, quantity, subtotal: 0, isPayItForward, redeemedFromPifId, priceOverride,
        variant: variant && { id: variant.id, name: variant.name },
      };

      let take = quantity;
      let available: number | undefined;
      if (!redeemedFromPifId) {
        const stock = await stockOf(product, variant?.id);
        const room = line.isPayItForward ? Math.floor(roomFor(line, stock)) : roomFor(line, stock);
        if (room < quantity) {
          available = stock;
          take = room;
          if (take <= 0) return { added: false, available };
        }
      }

      const { items } = get();
      const same = isPlain(line) ? items.find((i) => isPlain(i) && variantKey(i) === variantKey(line)) : undefined;
      await reprice(same
        ? items.map((i) => (i === same ? { ...i, quantity: roundQuantity(i.quantity + take) } : i))
        : [...items, { ...line, quantity: take }]);
      return { added: true, available };
    }),

    addGiftCard: (number, amount, name) => inOrder(async () => {
      const value = roundMoney(amount);
      const product: Product = {
        id: `giftcard-${number}`, workspace_id: useSettingsStore.getState().workspaceId, name, barcode: number, sku: number,
        sale_price: value, cost_price: 0, stock_quantity: 1, min_stock_level: 0, is_quick_key: false, age_restricted: false,
      };
      await reprice([...get().items, { id: generateId(), product, quantity: 1, subtotal: value, giftCard: { number, amount: value } }]);
    }),

    removeFromCart: (cartItemId) => inOrder(() => reprice(get().items.filter((i) => i.id !== cartItemId))),

    updateQuantity: (cartItemId, quantity) => inOrder(async () => {
      const line = get().items.find((i) => i.id === cartItemId);
      if (!line) return 0;
      if (!(quantity > 0)) {
        await reprice(get().items.filter((i) => i.id !== cartItemId));
        return 0;
      }
      // Each of these stands for exactly one thing
      if (line.giftCard || line.redeemedFromPifId) return line.quantity;
      if (line.isPayItForward) quantity = Math.max(1, Math.round(quantity)); // gifts are whole things
      const free = quantity > line.quantity ? roomFor(line, await stockOf(line.product, line.variant?.id), line.id) : Infinity;
      const room = line.isPayItForward ? Math.floor(free) : free; // gifts are whole things
      const next = roundQuantity(Math.max(Math.min(quantity, room), Math.min(line.quantity, quantity)));
      await reprice(get().items.map((i) => (i.id === cartItemId ? { ...i, quantity: next } : i)));
      return next;
    }),

    clearCart: () => {
      set({ items: [], customer: null });
      void inOrder(async () => set({ items: [], customer: null })); // also after changes still in the queue
    },

    setItems: (items) => inOrder(() => reprice(items)),
    setCustomer: (customer) => set({ customer }),

    parkOrder: (note, userId) => inOrder(async () => {
      const { items, customer } = get();
      if (items.length === 0) return false;
      await db.parked_sales.add({
        id: generateId(), items, parked_at: new Date().toISOString(), note, customer_id: customer?.id, user_id: userId,
      });
      set({ items: [], customer: null });
      return true;
    }),

    restoreOrder: (parkedSale) => inOrder(async () => {
      const current = get();
      const stored = await db.parked_sales.get(parkedSale.id);
      if (!stored) return []; // another window took it
      if (current.items.length > 0) {
        await db.parked_sales.add({
          id: generateId(), items: current.items, parked_at: new Date().toISOString(), customer_id: current.customer?.id,
        });
      }
      const customer = stored.customer_id ? await db.customers.get(stored.customer_id) : undefined;
      set({ items: [], customer: customer && !customer._deleted ? customer : null });

      const lines: CartItem[] = [];
      const short = new Set<string>();
      const used = new Map<string, number>();
      for (const parked of stored.items) {
        let line = parked;
        if (!line.giftCard && !line.redeemedFromPifId) {
          const product = await db.products.get(line.product.id);
          const variant = line.variant ? await db.product_variants.get(line.variant.id) : undefined;
          if (!product || product._deleted || (line.variant && (!variant || variant._deleted || !variant.is_active))) {
            short.add(line.product.name); // no longer sold
            continue;
          }
          const now = variant ?? product;
          line = {
            ...line,
            variant: variant ?? line.variant,
            product: { ...line.product, ...product, sale_price: now.sale_price, cost_price: now.cost_price },
          };
        }
        let quantity = line.isPayItForward ? Math.floor(line.quantity) : line.quantity;
        if (!line.giftCard && !line.redeemedFromPifId) {
          const key = variantKey(line);
          // Rounded to grams: 1.4 - 0.4 is otherwise just under one whole unit
          const room = roundQuantity(roomFor(line, await stockOf(line.product, line.variant?.id)) - (used.get(key) ?? 0));
          if (quantity > room) {
            quantity = Math.max(0, line.isPayItForward ? Math.floor(room) : roundQuantity(room));
            short.add(line.product.name);
          }
          used.set(key, (used.get(key) ?? 0) + quantity);
        }
        if (quantity > 0) lines.push({ ...line, quantity });
      }
      await reprice(lines);
      await db.parked_sales.delete(stored.id);
      return [...short];
    }),

    getTotal: () => cartTotal(get().items),
    getItemCount: () => get().items.reduce((count, i) => count + (Number.isInteger(i.quantity) ? i.quantity : 1), 0),
  };
});

/** Weights keep grams */
const roundQuantity = (quantity: number) => Math.round(quantity * 1000) / 1000;

import Dexie from 'dexie';
import { db, LocalStockMovement } from '../database/dexieDb';
import type { StockAdjustmentReason } from '../types';
import type { BatchHistoryEntry } from './BatchService';

/** A movement as this service writes it: with who did it and, for a variant, which one. */
export interface StockMovementRecord extends LocalStockMovement {
  user_id?: string;
  variant_id?: string;
}

export interface StockHistoryEntry extends StockMovementRecord {
  /** Name of the person, when the movement or the sale behind it says who */
  by?: string;
  variantName?: string;
}

export type StockChange = {
  productId: string;
  /** Corrects this variant instead of the product itself */
  variantId?: string;
  reason?: StockAdjustmentReason;
  /** restock is for opening stock and goods that arrive; everything else is a correction */
  movement?: 'correction' | 'restock';
  notes?: string;
  userId?: string;
  locationId?: string;
} & ({ quantityChange: number; setTo?: never } | { setTo: number; quantityChange?: never });

/** Weighed goods are counted in grams */
const roundQuantity = (quantity: number) => Math.round(quantity * 1000) / 1000;

/** Why and by whom batches were trimmed, when the caller knows. */
export interface BatchTrimDetails {
  userId?: string;
  reason?: StockAdjustmentReason;
  notes?: string;
}

/**
 * Cuts the batches of a product down to what its stock says, soonest expiry first, and logs
 * every unit it takes as an `adjust` line. It runs in the transaction of the caller, so stock
 * and batches change together or not at all.
 */
export async function trimBatchesToStock(productId: string, stock: number, details: BatchTrimDetails = {}): Promise<void> {
  const batches = await db.product_batches.where('product_id').equals(productId).filter((b) => !b._deleted).toArray();
  // Stock that sales took below zero holds no units that a batch could still account for
  let excess = roundQuantity(batches.reduce((sum, b) => sum + b.quantity, 0) - Math.max(stock, 0));
  if (!(excess > 0)) return;

  const now = new Date().toISOString();
  const oldest = [...batches].sort((a, b) =>
    (a.expiry_date || '9999').localeCompare(b.expiry_date || '9999') || a.received_at.localeCompare(b.received_at));

  for (const batch of oldest) {
    if (excess <= 0) break;
    const take = roundQuantity(Math.min(batch.quantity, excess));
    if (!(take > 0)) continue;
    const left = roundQuantity(batch.quantity - take);
    const entry: BatchHistoryEntry = {
      id: crypto.randomUUID(),
      batch_id: batch.id,
      type: 'adjust',
      quantity: -take,
      balance_after: left,
      created_at: now,
      ...(details.reason && { reason: details.reason }),
      ...(details.notes && { notes: details.notes }),
      ...(details.userId && { user_id: details.userId }),
      _synced: false,
      _dirty: true,
    };
    await db.batch_transactions.add(entry);
    await db.product_batches.update(batch.id, { quantity: left, is_depleted: left === 0, _dirty: true });
    excess = roundQuantity(excess - take);
  }
}

/** The tables of a transaction that is already running, or null when there is none. */
const runningScope = (): string[] | null => {
  const parent = Dexie.currentTransaction;
  return parent && parent.db === db ? parent.storeNames : null;
};

export const StockService = {
  /**
   * Corrects the stock of one product or variant. The movement and the new stock level are
   * written together, based on the stored level and not on what a screen last showed.
   */
  async adjustStock(data: StockChange): Promise<number> {
    const now = new Date().toISOString();
    // A caller that already runs a transaction decides what is written together; asking it for
    // a table it cannot see would end that transaction
    const scope = runningScope();
    const sees = (name: string) => !scope || scope.includes(name);
    const tables = [db.products, db.stock_movements, db.product_variants, db.product_batches, db.batch_transactions]
      .filter((table) => sees(table.name));
    const trims = sees('product_batches') && sees('batch_transactions');
    return db.transaction('rw', tables, async () => {
      const product = await db.products.get(data.productId);
      if (!product) throw new Error('Product not found');
      const variant = data.variantId ? await db.product_variants.get(data.variantId) : undefined;
      if (data.variantId && variant?.product_id !== product.id) throw new Error('Variant not found');

      const current = (variant ?? product).stock_quantity ?? 0;
      const quantity = roundQuantity(data.setTo ?? current + data.quantityChange);
      const change = roundQuantity(quantity - current);
      // Sales may have taken the level below zero; adding to it must still work
      if (quantity < 0 && change < 0) throw new Error('Cannot reduce stock below 0');
      if (change === 0) return quantity;

      const movement: StockMovementRecord = {
        id: crypto.randomUUID(),
        workspace_id: product.workspace_id,
        location_id: data.locationId ?? product.location_id,
        product_id: product.id,
        variant_id: variant?.id,
        user_id: data.userId,
        quantity_change: change,
        reason: data.movement ?? 'correction',
        adjustment_reason: data.reason,
        adjustment_notes: data.notes,
        created_at: now,
        synced_at: '',
        _synced: false,
      };
      await db.stock_movements.add(movement);

      const level = { stock_quantity: quantity, updated_at: now, _synced: false, _dirty: true };
      if (variant) await db.product_variants.update(variant.id, level);
      else await db.products.update(product.id, level);

      // A product without variants keeps its units in batches: stock that goes down takes them out of the batches
      if (trims && change < 0 && !data.variantId) {
        const variants = await db.product_variants.where('product_id').equals(product.id).filter((v) => !v._deleted && v.is_active).count();
        if (variants === 0) {
          await trimBatchesToStock(product.id, quantity, { userId: data.userId, reason: data.reason, notes: data.notes });
        }
      }
      return quantity;
    });
  },

  /** Every stock change of a product and its variants, newest first. */
  async getHistory(productId: string, limit = 200): Promise<StockHistoryEntry[]> {
    const movements: StockMovementRecord[] = await db.stock_movements.where('product_id').equals(productId).toArray();
    const recent = movements.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? '')).slice(0, limit);

    const references = recent.map((m) => m.reference_id ?? '');
    const [sales, returns, users, cashiers, variants] = await Promise.all([
      db.sales.bulkGet(references),
      db.returns.bulkGet(references),
      db.users.toArray(),
      db.cashiers.toArray(),
      db.product_variants.where('product_id').equals(productId).toArray(),
    ]);
    const names = new Map([...cashiers, ...users].map((p) => [p.id, p.full_name || p.username]));
    const variantNames = new Map(variants.map((v) => [v.id, v.name]));

    return recent.map((movement, i) => ({
      ...movement,
      by: names.get(movement.user_id ?? sales[i]?.user_id ?? returns[i]?.user_id ?? ''),
      variantName: movement.variant_id ? variantNames.get(movement.variant_id) : undefined,
    }));
  },
};

import { db, LocalProductBatch, LocalBatchTransaction } from '../database/dexieDb';
import type { ProductBatch, StockAdjustmentReason } from '../types';
import type { StockMovementRecord } from './StockService';

/** A batch history line with why and by whom, where a person did it. */
export interface BatchHistoryEntry extends LocalBatchTransaction {
  reason?: StockAdjustmentReason;
  notes?: string;
  user_id?: string;
}

/** The calendar day of an expiry date, stored as YYYY-MM-DD or as a full timestamp. */
export const expiryDay = (value: string): string => {
  if (value.length <= 10) return value;
  const date = new Date(value);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};

/** Whole days from today: 0 on the last day, negative once expired. */
export const daysToExpiry = (value: string, now = new Date()): number => {
  const [year, month, day] = expiryDay(value).split('-').map(Number);
  return Math.round((Date.UTC(year, month - 1, day) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
};

/** Weighed goods are counted in grams */
const roundQuantity = (quantity: number) => Math.round(quantity * 1000) / 1000;

const stockTables = () => [db.products, db.product_variants, db.product_batches, db.batch_transactions, db.stock_movements];

/** Takes units out of one batch and records it. Product stock is the caller's business. */
async function takeFromBatch(
  batch: LocalProductBatch,
  quantity: number,
  details: Pick<BatchHistoryEntry, 'reason' | 'notes' | 'user_id'> = {},
): Promise<void> {
  const left = roundQuantity(batch.quantity - quantity);
  const entry: BatchHistoryEntry = {
    id: crypto.randomUUID(),
    batch_id: batch.id,
    type: 'waste',
    quantity: -quantity,
    balance_after: left,
    created_at: new Date().toISOString(),
    ...details,
    _synced: false,
    _dirty: true,
  };
  await db.batch_transactions.add(entry);
  await db.product_batches.update(batch.id, { quantity: left, is_depleted: left === 0, _dirty: true });
}

/** Stock that no batch accounts for yet. */
async function unbatched(productId: string, stock: number): Promise<number> {
  const batches = await db.product_batches.where('product_id').equals(productId).filter((b) => !b._deleted).toArray();
  return Math.max(0, roundQuantity(stock - batches.reduce((sum, b) => sum + b.quantity, 0)));
}

export const BatchService = {
  async addBatch(data: {
    workspaceId: string;
    productId: string;
    locationId?: string;
    batchNumber?: string;
    lotNumber?: string;
    quantity: number;
    cost: number;
    expiryDate?: string;
    supplierId?: string;
    notes?: string;
    userId?: string;
  }): Promise<ProductBatch> {
    const now = new Date().toISOString();
    const batch: LocalProductBatch = {
      id: crypto.randomUUID(),
      workspace_id: data.workspaceId,
      product_id: data.productId,
      location_id: data.locationId,
      batch_number: data.batchNumber,
      lot_number: data.lotNumber,
      quantity: data.quantity,
      cost: data.cost,
      expiry_date: data.expiryDate,
      received_at: now,
      is_expired: false,
      is_depleted: false,
      supplier_id: data.supplierId,
      notes: data.notes,
      created_at: now,
      _synced: false,
      _dirty: true,
    };

    await db.product_batches.add(batch);

    // Record receive transaction
    await db.batch_transactions.add({
      id: crypto.randomUUID(),
      batch_id: batch.id,
      type: 'receive',
      quantity: data.quantity,
      balance_after: data.quantity,
      user_id: data.userId,
      created_at: now,
      _synced: false,
      _dirty: true,
    } as BatchHistoryEntry);

    return batch;
  },

  /**
   * Books a delivery as a batch. With `addToStock` the product stock grows with it;
   * without, the batch only labels units that are already counted in stock.
   */
  async receive(data: {
    workspaceId: string;
    productId: string;
    locationId?: string;
    batchNumber?: string;
    quantity: number;
    cost: number;
    expiryDate?: string;
    supplierId?: string;
    addToStock: boolean;
    userId?: string;
  }): Promise<ProductBatch> {
    if (!(data.quantity > 0)) throw new Error('INVALID_QUANTITY');
    return db.transaction('rw', stockTables(), async () => {
      const product = await db.products.get(data.productId);
      if (!product || product._deleted) throw new Error('PRODUCT_NOT_FOUND');
      // Sales take variant stock from the variant and never from a batch
      const variant = await db.product_variants.where('product_id').equals(product.id).filter((v) => !v._deleted && v.is_active).first();
      if (variant) throw new Error('HAS_VARIANTS');

      if (!data.addToStock && data.quantity > (await unbatched(product.id, product.stock_quantity))) {
        throw new Error('MORE_THAN_UNBATCHED');
      }
      const batch = await this.addBatch(data);

      if (data.addToStock) {
        const now = new Date().toISOString();
        const movement: StockMovementRecord = {
          id: crypto.randomUUID(),
          workspace_id: product.workspace_id,
          location_id: data.locationId ?? product.location_id,
          product_id: product.id,
          user_id: data.userId,
          quantity_change: data.quantity,
          reason: 'restock',
          batch_number: data.batchNumber,
          created_at: now,
          synced_at: '',
          _synced: false,
        };
        await db.stock_movements.add(movement);
        await db.products.update(product.id, {
          stock_quantity: roundQuantity(product.stock_quantity + data.quantity),
          updated_at: now,
          _synced: false,
          _dirty: true,
        });
      }
      return batch;
    });
  },

  /**
   * Throws units of a batch away: the batch and the product stock go down together.
   * A batch can hold more than the stock says (sales pass over expired batches), so those
   * phantom units leave the batch alone and only real stock is taken. Stock stops at zero.
   */
  async writeOff(data: {
    batchId: string;
    quantity: number;
    reason: StockAdjustmentReason;
    notes?: string;
    userId?: string;
  }): Promise<void> {
    await db.transaction('rw', stockTables(), async () => {
      const batch = await db.product_batches.get(data.batchId);
      if (!batch || batch._deleted) throw new Error('BATCH_NOT_FOUND');
      if (!(data.quantity > 0) || data.quantity > batch.quantity) throw new Error('INVALID_QUANTITY');
      const batched = await db.product_batches.where('product_id').equals(batch.product_id).filter((b) => !b._deleted).toArray();
      const totalBatches = roundQuantity(batched.reduce((sum, b) => sum + b.quantity, 0));
      await takeFromBatch(batch, data.quantity, { reason: data.reason, notes: data.notes, user_id: data.userId });

      const product = await db.products.get(batch.product_id);
      const stock = Math.max(product?.stock_quantity ?? 0, 0);
      // What the batches still hold after the write-off can be more than the stock: only the part beyond it is real
      const removed = roundQuantity(Math.min(data.quantity, Math.max(0, stock - (totalBatches - data.quantity))));
      if (!product || removed === 0) return;
      const now = new Date().toISOString();
      const movement: StockMovementRecord = {
        id: crypto.randomUUID(),
        workspace_id: product.workspace_id,
        location_id: batch.location_id ?? product.location_id,
        product_id: product.id,
        user_id: data.userId,
        quantity_change: -removed,
        reason: 'waste',
        adjustment_reason: data.reason,
        adjustment_notes: data.notes,
        batch_number: batch.batch_number,
        created_at: now,
        synced_at: '',
        _synced: false,
      };
      await db.stock_movements.add(movement);
      await db.products.update(product.id, {
        stock_quantity: roundQuantity(product.stock_quantity - removed),
        updated_at: now,
        _synced: false,
        _dirty: true,
      });
    });
  },

  /** Everything that happened to one batch, newest first. */
  async getHistory(batchId: string): Promise<BatchHistoryEntry[]> {
    const entries: BatchHistoryEntry[] = await db.batch_transactions.where('batch_id').equals(batchId).toArray();
    return entries.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));
  },

  async consumeFromBatches(productId: string, quantity: number, locationId?: string): Promise<{
    consumed: Array<{ batch_id: string; batch_number?: string; consumed: number; cost: number }>;
    shortage: number;
  }> {
    // The date is checked too: the is_expired flag is only set when someone opens the batch screen
    const sellable = (b: LocalProductBatch) =>
      !b._deleted && !b.is_expired && !b.is_depleted && b.quantity > 0 && !(b.expiry_date && daysToExpiry(b.expiry_date) < 0);

    // What expires first is sold first; batches without a date come last
    let query = db.product_batches
      .where('product_id')
      .equals(productId)
      .filter(sellable);

    if (locationId) {
      query = db.product_batches
        .where('product_id')
        .equals(productId)
        .filter(b => sellable(b) && b.location_id === locationId);
    }

    const batches = (await query.toArray()).sort((a, b) =>
      (a.expiry_date || '9999').localeCompare(b.expiry_date || '9999') || a.received_at.localeCompare(b.received_at));
    const consumed: Array<{ batch_id: string; batch_number?: string; consumed: number; cost: number }> = [];
    let remaining = quantity;
    const now = new Date().toISOString();

    for (const batch of batches) {
      if (remaining <= 0) break;

      // Weighed goods: every step is rounded, so the batch never keeps a fraction of a gram
      const fromBatch = roundQuantity(Math.min(batch.quantity, remaining));
      const newQty = roundQuantity(batch.quantity - fromBatch);

      await db.batch_transactions.add({
        id: crypto.randomUUID(),
        batch_id: batch.id,
        type: 'sell',
        quantity: -fromBatch,
        balance_after: newQty,
        created_at: now,
        _synced: false,
        _dirty: true,
      } as LocalBatchTransaction);

      await db.product_batches.update(batch.id, {
        quantity: newQty,
        is_depleted: newQty === 0,
        _dirty: true,
      });

      consumed.push({
        batch_id: batch.id,
        batch_number: batch.batch_number,
        consumed: fromBatch,
        cost: batch.cost || 0,
      });

      remaining = roundQuantity(remaining - fromBatch);
    }

    return { consumed, shortage: roundQuantity(remaining) };
  },

  async markExpiredBatches(workspaceId: string): Promise<number> {
    return db.transaction('rw', db.product_batches, async () => {
      const expired = await db.product_batches
        .where('workspace_id')
        .equals(workspaceId)
        .filter(b => !b.is_expired && b.expiry_date != null && daysToExpiry(b.expiry_date) < 0 && b.quantity > 0)
        .toArray();

      for (const batch of expired) {
        await db.product_batches.update(batch.id, { is_expired: true, _dirty: true });
      }

      return expired.length;
    });
  },

  async getActiveBatches(workspaceId: string): Promise<ProductBatch[]> {
    return db.product_batches
      .where('workspace_id')
      .equals(workspaceId)
      .filter(b => b.quantity > 0 && !b.is_depleted && !b._deleted)
      .toArray();
  },

  async getExpiringSoon(workspaceId: string, daysAhead: number = 30, locationId?: string): Promise<ProductBatch[]> {
    return db.product_batches
      .where('workspace_id')
      .equals(workspaceId)
      .filter(b =>
        !b._deleted &&
        !b.is_expired &&
        !b.is_depleted &&
        // Counted in days: stored dates come both with and without a time
        Boolean(b.expiry_date) &&
        daysToExpiry(b.expiry_date as string) >= 0 &&
        daysToExpiry(b.expiry_date as string) <= daysAhead &&
        b.quantity > 0 &&
        (!locationId || b.location_id === locationId)
      )
      .sortBy('expiry_date');
  },

  /** Empties a batch record without touching product stock. Screens use `writeOff`. */
  async wasteExpiredBatch(batchId: string): Promise<void> {
    const batch = await db.product_batches.get(batchId);
    if (!batch) throw new Error('BATCH_NOT_FOUND');
    await takeFromBatch(batch, batch.quantity);
  },

  async getBatchesByProduct(productId: string, includeEmpty: boolean = false): Promise<ProductBatch[]> {
    return db.product_batches
      .where('product_id')
      .equals(productId)
      .filter(b => includeEmpty || b.quantity > 0)
      .sortBy('received_at');
  },
};

import { db } from '../database/dexieDb';
import type { StockAdjustmentReason } from '../types';

export const StockService = {
  /**
   * Corrects the stock of one product. The movement and the new stock level are
   * written together, based on the stored level and not on what a screen last showed.
   */
  async adjustStock(data: {
    productId: string;
    quantityChange: number;
    reason: StockAdjustmentReason;
    notes?: string;
  }): Promise<number> {
    const now = new Date().toISOString();
    return db.transaction('rw', db.products, db.stock_movements, async () => {
      const product = await db.products.get(data.productId);
      if (!product) throw new Error('Product not found');

      const quantity = (product.stock_quantity ?? 0) + data.quantityChange;
      if (quantity < 0) throw new Error('Cannot reduce stock below 0');

      await db.stock_movements.add({
        id: crypto.randomUUID(),
        workspace_id: product.workspace_id,
        product_id: product.id,
        quantity_change: data.quantityChange,
        reason: 'correction',
        adjustment_reason: data.reason,
        adjustment_notes: data.notes,
        created_at: now,
        synced_at: '',
        _synced: false,
      });
      await db.products.update(product.id, {
        stock_quantity: quantity, updated_at: now, _synced: false, _dirty: true,
      });
      return quantity;
    });
  },
};

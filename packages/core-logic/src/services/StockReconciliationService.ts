import { db, LocalStockReconciliation, LocalReconciliationCount, LocalStockAdjustment } from '../database/dexieDb';
import type { StockReconciliation, ReconciliationCount, StockAdjustment } from '../types';

export const StockReconciliationService = {
  async startReconciliation(data: {
    workspaceId: string;
    locationId?: string;
    startedBy: string;
  }): Promise<StockReconciliation> {
    // Check for existing in-progress reconciliation
    const existing = await db.stock_reconciliations
      .where('workspace_id')
      .equals(data.workspaceId)
      .filter(r => r.status === 'in_progress' && r.location_id === (data.locationId || undefined))
      .first();

    if (existing) throw new Error('RECONCILIATION_IN_PROGRESS');

    const now = new Date().toISOString();

    // Get all products for this workspace/location
    let productsQuery = db.products
      .where('workspace_id')
      .equals(data.workspaceId);

    const products = await productsQuery.toArray();
    const locationProducts = data.locationId
      ? products.filter(p => !p.location_id || p.location_id === data.locationId)
      : products;

    const reconciliation: LocalStockReconciliation = {
      id: crypto.randomUUID(),
      workspace_id: data.workspaceId,
      location_id: data.locationId,
      started_by: data.startedBy,
      status: 'in_progress',
      total_products: locationProducts.length,
      counted_products: 0,
      total_variance: 0,
      total_variance_value: 0,
      started_at: now,
      _synced: false,
      _dirty: true,
    };

    await db.stock_reconciliations.add(reconciliation);

    // Create count entries for all products
    const counts: LocalReconciliationCount[] = locationProducts.map(p => ({
      id: crypto.randomUUID(),
      reconciliation_id: reconciliation.id,
      product_id: p.id,
      product_name: p.name,
      system_quantity: p.stock_quantity,
      counted_quantity: 0,
      variance: 0,
      variance_value: 0,
      cost_price: p.cost_price,
      _synced: false,
      _dirty: true,
    }));

    if (counts.length > 0) {
      await db.reconciliation_counts.bulkAdd(counts);
    }

    return reconciliation;
  },

  async getReconciliation(id: string): Promise<StockReconciliation | undefined> {
    return db.stock_reconciliations.get(id);
  },

  async getReconciliations(workspaceId: string): Promise<StockReconciliation[]> {
    return db.stock_reconciliations
      .where('workspace_id')
      .equals(workspaceId)
      .reverse()
      .sortBy('started_at');
  },

  async getCounts(reconciliationId: string): Promise<ReconciliationCount[]> {
    return db.reconciliation_counts
      .where('reconciliation_id')
      .equals(reconciliationId)
      .toArray();
  },

  async updateCount(countId: string, countedQuantity: number, userId: string): Promise<ReconciliationCount> {
    const count = await db.reconciliation_counts.get(countId);
    if (!count) throw new Error('COUNT_NOT_FOUND');

    const variance = countedQuantity - count.system_quantity;
    const varianceValue = variance * count.cost_price;

    await db.reconciliation_counts.update(countId, {
      counted_quantity: countedQuantity,
      variance,
      variance_value: varianceValue,
      counted_at: new Date().toISOString(),
      counted_by: userId,
      _dirty: true,
    });

    // Update reconciliation totals
    const reconciliation = await db.stock_reconciliations.get(count.reconciliation_id);
    if (reconciliation) {
      const allCounts = await this.getCounts(count.reconciliation_id);
      const countedProducts = allCounts.filter(c => c.counted_at).length + (count.counted_at ? 0 : 1);
      const totalVariance = allCounts.reduce((sum, c) => sum + (c.id === countId ? variance : c.variance), 0);
      const totalVarianceValue = allCounts.reduce((sum, c) => sum + (c.id === countId ? varianceValue : c.variance_value), 0);

      await db.stock_reconciliations.update(count.reconciliation_id, {
        counted_products: countedProducts,
        total_variance: totalVariance,
        total_variance_value: totalVarianceValue,
        _dirty: true,
      });
    }

    return { ...count, counted_quantity: countedQuantity, variance, variance_value: varianceValue };
  },

  async completeReconciliation(id: string, userId: string, applyAdjustments: boolean = true): Promise<StockAdjustment[]> {
    const reconciliation = await db.stock_reconciliations.get(id);
    if (!reconciliation) throw new Error('RECONCILIATION_NOT_FOUND');
    if (reconciliation.status !== 'in_progress') throw new Error('RECONCILIATION_NOT_IN_PROGRESS');

    const now = new Date().toISOString();
    const adjustments: LocalStockAdjustment[] = [];

    if (applyAdjustments) {
      const counts = await this.getCounts(id);
      const variances = counts.filter(c => c.variance !== 0);

      for (const count of variances) {
        const adjustment: LocalStockAdjustment = {
          id: crypto.randomUUID(),
          workspace_id: reconciliation.workspace_id,
          location_id: reconciliation.location_id,
          product_id: count.product_id,
          reconciliation_id: id,
          quantity_change: count.variance,
          reason: `Stock reconciliation adjustment (variance: ${count.variance})`,
          adjusted_by: userId,
          created_at: now,
          _synced: false,
          _dirty: true,
        };
        adjustments.push(adjustment);

        // Apply stock adjustment to product
        const product = await db.products.get(count.product_id);
        if (product) {
          await db.products.update(count.product_id, {
            stock_quantity: product.stock_quantity + count.variance,
            _dirty: true,
          });
        }
      }

      if (adjustments.length > 0) {
        await db.stock_adjustments.bulkAdd(adjustments);
      }
    }

    await db.stock_reconciliations.update(id, {
      status: 'completed',
      completed_at: now,
      completed_by: userId,
      _dirty: true,
    });

    return adjustments;
  },

  async cancelReconciliation(id: string): Promise<void> {
    await db.stock_reconciliations.update(id, {
      status: 'cancelled',
      _dirty: true,
    });
  },
};

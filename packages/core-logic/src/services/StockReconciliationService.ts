import { db, LocalStockReconciliation, LocalReconciliationCount, LocalStockAdjustment } from '../database/dexieDb';
import type { ReconciliationCount, StockAdjustment } from '../types';
import { roundMoney, sumMoney } from '../utils/money';
import type { StockMovementRecord } from './StockService';
import { trimBatchesToStock } from './StockService';

export type CountScope = 'all' | 'favourites' | 'low';

/** A stock count as it is stored: the shared shape plus what only this device shows. */
export interface StockCount extends LocalStockReconciliation {
  name?: string;
  scope?: CountScope;
  /** Lines that differed when the count was applied */
  difference_products?: number;
}

/** One thing to count: a product, or one variant of it. It is counted once `counted_at` is set. */
export interface CountLine extends LocalReconciliationCount {
  variant_id?: string;
}

export type CountCandidate = Pick<CountLine, 'product_id' | 'variant_id' | 'product_name' | 'system_quantity' | 'cost_price'>;

/** Weighed goods are counted in grams */
const roundQuantity = (quantity: number) => Math.round(quantity * 1000) / 1000;

const lineTables = () => [db.stock_reconciliations, db.reconciliation_counts, db.products, db.product_variants];

/** What a count with this scope contains. Products with variants are counted per variant. */
async function candidates(workspaceId: string, scope: CountScope, locationId?: string): Promise<CountCandidate[]> {
  const [products, variants] = await Promise.all([
    db.products.where('workspace_id').equals(workspaceId).toArray(),
    db.product_variants.filter((v) => !v._deleted && v.is_active).toArray(),
  ]);
  return products
    .filter((p) => !p._deleted && (!locationId || !p.location_id || p.location_id === locationId))
    .filter((p) => scope !== 'favourites' || p.is_quick_key)
    .sort((a, b) => a.name.localeCompare(b.name))
    .flatMap((p) => {
      const own = variants.filter((v) => v.product_id === p.id);
      if (own.length === 0) {
        if (scope === 'low' && p.stock_quantity > (p.min_stock_level ?? 0)) return [];
        return [{ product_id: p.id, product_name: p.name, system_quantity: p.stock_quantity, cost_price: p.cost_price }];
      }
      return own
        .filter((v) => scope !== 'low' || v.stock_quantity <= v.min_stock_level)
        .map((v) => ({ product_id: p.id, variant_id: v.id, product_name: `${p.name} (${v.name})`, system_quantity: v.stock_quantity, cost_price: v.cost_price }));
    });
}

const newLine = (reconciliationId: string, candidate: CountCandidate): CountLine => ({
  id: crypto.randomUUID(),
  reconciliation_id: reconciliationId,
  ...candidate,
  counted_quantity: 0,
  variance: 0,
  variance_value: 0,
  _synced: false,
  _dirty: true,
});

export const StockReconciliationService = {
  getCandidates: candidates,

  /** Starts a count of the chosen products, header and lines together. */
  async start(data: {
    workspaceId: string;
    locationId?: string;
    startedBy: string;
    scope: CountScope;
    name?: string;
  }): Promise<StockCount> {
    return db.transaction('rw', lineTables(), async () => {
      const lines = await candidates(data.workspaceId, data.scope, data.locationId);
      if (lines.length === 0) throw new Error('NOTHING_TO_COUNT');
      return this.startReconciliation({ ...data, lines });
    });
  },

  /** The writing part of `start`. Without `lines` it takes every product. */
  async startReconciliation(data: {
    workspaceId: string;
    locationId?: string;
    startedBy: string;
    scope?: CountScope;
    name?: string;
    lines?: CountCandidate[];
  }): Promise<StockCount> {
    const existing = await db.stock_reconciliations
      .where('workspace_id')
      .equals(data.workspaceId)
      .filter(r => r.status === 'in_progress' && r.location_id === (data.locationId || undefined))
      .first();

    if (existing) throw new Error('RECONCILIATION_IN_PROGRESS');

    let lines = data.lines;
    if (!lines) {
      const products = await db.products.where('workspace_id').equals(data.workspaceId).toArray();
      lines = products
        .filter((p) => !p._deleted && (!data.locationId || !p.location_id || p.location_id === data.locationId))
        .map((p) => ({ product_id: p.id, product_name: p.name, system_quantity: p.stock_quantity, cost_price: p.cost_price }));
    }

    const reconciliation: StockCount = {
      id: crypto.randomUUID(),
      workspace_id: data.workspaceId,
      location_id: data.locationId,
      started_by: data.startedBy,
      name: data.name?.trim() || undefined,
      scope: data.scope ?? 'all',
      status: 'in_progress',
      total_products: lines.length,
      counted_products: 0,
      total_variance: 0,
      total_variance_value: 0,
      started_at: new Date().toISOString(),
      _synced: false,
      _dirty: true,
    };

    await db.stock_reconciliations.add(reconciliation);
    if (lines.length > 0) {
      await db.reconciliation_counts.bulkAdd(lines.map((line) => newLine(reconciliation.id, line)));
    }

    return reconciliation;
  },

  /** Adds a product that was found on the shelf but is not part of the count yet. */
  async addLine(reconciliationId: string, productId: string, variantId?: string): Promise<CountLine> {
    return db.transaction('rw', lineTables(), async () => {
      const count = await db.stock_reconciliations.get(reconciliationId);
      if (count?.status !== 'in_progress') throw new Error('RECONCILIATION_NOT_IN_PROGRESS');
      const lines: CountLine[] = await db.reconciliation_counts.where('reconciliation_id').equals(reconciliationId).toArray();
      const present = lines.find((l) => l.product_id === productId && l.variant_id === variantId);
      if (present) return present;
      const all = await candidates(count.workspace_id, 'all');
      const candidate = all.find((c) => c.product_id === productId && c.variant_id === variantId);
      if (!candidate) throw new Error('PRODUCT_NOT_FOUND');
      const line = newLine(reconciliationId, candidate);
      await db.reconciliation_counts.add(line);
      await db.stock_reconciliations.update(reconciliationId, { total_products: lines.length + 1, _dirty: true });
      return line;
    });
  },

  async getReconciliation(id: string): Promise<StockCount | undefined> {
    return db.stock_reconciliations.get(id);
  },

  async getReconciliations(workspaceId: string): Promise<StockCount[]> {
    return db.stock_reconciliations
      .where('workspace_id')
      .equals(workspaceId)
      .reverse()
      .sortBy('started_at');
  },

  async getCounts(reconciliationId: string): Promise<CountLine[]> {
    return db.reconciliation_counts
      .where('reconciliation_id')
      .equals(reconciliationId)
      .toArray();
  },

  /** Saves what was typed for one line; null means "not counted". */
  async setCount(countId: string, quantity: number | null, userId: string, keepBaseline = false): Promise<ReconciliationCount> {
    return db.transaction('rw', lineTables(), () => this.updateCount(countId, quantity, userId, keepBaseline));
  },

  /** One scan adds one unit, or the pack size of a multi-pack barcode. */
  async addScan(countId: string, units: number, userId: string): Promise<ReconciliationCount> {
    return db.transaction('rw', lineTables(), async () => {
      const line = await db.reconciliation_counts.get(countId);
      if (!line) throw new Error('COUNT_NOT_FOUND');
      return this.updateCount(countId, Math.max(0, roundQuantity((line.counted_at ? line.counted_quantity : 0) + units)), userId, true);
    });
  },

  /**
   * The writing part of `setCount`. With `keepBaseline` the line keeps the stock it was
   * compared with when it was first counted, which is what correcting a typo needs.
   */
  async updateCount(countId: string, countedQuantity: number | null, userId: string, keepBaseline = false): Promise<ReconciliationCount> {
    const count: CountLine | undefined = await db.reconciliation_counts.get(countId);
    if (!count) throw new Error('COUNT_NOT_FOUND');
    if (countedQuantity !== null && !(countedQuantity >= 0)) throw new Error('INVALID_QUANTITY');

    // Compared with the stock at the moment of counting, not at the start of the count,
    // so units sold before the shelf was counted do not show up as missing. A line that is
    // already counted keeps that baseline while it is only scanned up: reading today's stock
    // on a later +1 would turn every unit sold since into a surplus. Typing a number counts
    // the shelf again and takes today's stock as the new baseline. Clearing the line resets it.
    let expected = count.system_quantity;
    if (!count.counted_at || (countedQuantity !== null && !keepBaseline)) {
      const stored = count.variant_id
        ? await db.product_variants.get(count.variant_id)
        : await db.products.get(count.product_id);
      expected = stored?.stock_quantity ?? count.system_quantity;
    }

    const counted = countedQuantity !== null;
    const variance = counted ? roundQuantity(countedQuantity - expected) : 0;
    const change = {
      system_quantity: expected,
      counted_quantity: countedQuantity ?? 0,
      variance,
      variance_value: roundMoney(variance * count.cost_price),
      counted_at: counted ? new Date().toISOString() : undefined,
      counted_by: counted ? userId : undefined,
    };
    await db.reconciliation_counts.update(countId, { ...change, _dirty: true });

    const reconciliation = await db.stock_reconciliations.get(count.reconciliation_id);
    if (reconciliation) {
      const lines = await this.getCounts(count.reconciliation_id);
      await db.stock_reconciliations.update(count.reconciliation_id, {
        counted_products: lines.filter((l) => l.counted_at).length,
        total_variance: roundQuantity(lines.reduce((sum, l) => sum + l.variance, 0)),
        total_variance_value: sumMoney(lines.map((l) => l.variance_value)),
        _dirty: true,
      });
    }

    return { ...count, ...change };
  },

  /**
   * Finishes the count. Each difference is added to the stock of today instead of
   * overwriting it with the counted number, so sales made during the count stay sold.
   */
  async completeReconciliation(id: string, userId: string, applyAdjustments: boolean = true): Promise<StockAdjustment[]> {
    const tables = [...lineTables(), db.stock_movements, db.stock_adjustments, db.product_batches, db.batch_transactions];
    return db.transaction('rw', tables, async () => {
      const reconciliation = await db.stock_reconciliations.get(id);
      if (!reconciliation) throw new Error('RECONCILIATION_NOT_FOUND');
      if (reconciliation.status !== 'in_progress') throw new Error('RECONCILIATION_NOT_IN_PROGRESS');

      const now = new Date().toISOString();
      const adjustments: LocalStockAdjustment[] = [];
      const applied: CountLine[] = [];

      if (applyAdjustments) {
        const lines = await this.getCounts(id);
        for (const line of lines.filter((l) => l.counted_at && l.variance !== 0)) {
          const product = await db.products.get(line.product_id);
          const variant = line.variant_id ? await db.product_variants.get(line.variant_id) : undefined;
          // Deleted since it was counted: there is no stock left to correct
          if (!product || product._deleted || (line.variant_id && (!variant || variant._deleted))) continue;

          const movement: StockMovementRecord = {
            id: crypto.randomUUID(),
            workspace_id: reconciliation.workspace_id,
            location_id: reconciliation.location_id ?? product.location_id,
            product_id: line.product_id,
            variant_id: line.variant_id,
            user_id: userId,
            quantity_change: line.variance,
            reason: 'correction',
            adjustment_reason: 'counting_error',
            reference_id: id,
            created_at: now,
            synced_at: '',
            _synced: false,
          };
          await db.stock_movements.add(movement);

          const level = {
            stock_quantity: roundQuantity((variant ?? product).stock_quantity + line.variance),
            updated_at: now,
            _synced: false,
            _dirty: true,
          };
          if (variant) await db.product_variants.update(variant.id, level);
          else {
            await db.products.update(product.id, level);
            // A product without variants keeps its units in batches: a shortage takes them out of the batches
            if (line.variance < 0) {
              await trimBatchesToStock(line.product_id, level.stock_quantity, { userId, reason: 'counting_error' });
            }
          }

          adjustments.push({
            id: crypto.randomUUID(),
            workspace_id: reconciliation.workspace_id,
            location_id: reconciliation.location_id,
            product_id: line.product_id,
            reconciliation_id: id,
            quantity_change: line.variance,
            reason: 'counting_error',
            adjusted_by: userId,
            created_at: now,
            _synced: false,
            _dirty: true,
          });
          applied.push(line);
        }
        if (adjustments.length > 0) await db.stock_adjustments.bulkAdd(adjustments);
      }

      await db.stock_reconciliations.update(id, {
        status: 'completed',
        completed_at: now,
        completed_by: userId,
        difference_products: applied.length,
        total_variance: roundQuantity(applied.reduce((sum, l) => sum + l.variance, 0)),
        total_variance_value: sumMoney(applied.map((l) => l.variance_value)),
        _dirty: true,
      } as Partial<StockCount>);

      return adjustments;
    });
  },

  async cancelReconciliation(id: string): Promise<void> {
    await db.transaction('rw', db.stock_reconciliations, async () => {
      const count = await db.stock_reconciliations.get(id);
      if (!count) throw new Error('RECONCILIATION_NOT_FOUND');
      // Applied or cancelled already: the stock it corrected stays as it is
      if (count.status !== 'in_progress') throw new Error('RECONCILIATION_NOT_IN_PROGRESS');
      await db.stock_reconciliations.update(id, {
        status: 'cancelled',
        _dirty: true,
      });
    });
  },
};


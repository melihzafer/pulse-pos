import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../database/dexieDb';
import { BatchService, daysToExpiry } from '../BatchService';
import { StockReconciliationService as Counts } from '../StockReconciliationService';

const W = 'ws-1';
const product = (id: string, stock: number, extra: Record<string, unknown> = {}) => ({
  id, workspace_id: W, name: `Product ${id}`, cost_price: 0.5, sale_price: 1, stock_quantity: stock,
  min_stock_level: 5, is_quick_key: false, age_restricted: false, ...extra,
});
const stockOf = async (id: string) => (await db.products.get(id))?.stock_quantity;
const lineFor = async (countId: string, productId: string) => {
  const line = (await Counts.getCounts(countId)).find((l) => l.product_id === productId);
  if (!line) throw new Error('no line');
  return line;
};

beforeEach(async () => {
  await Promise.all([
    db.products, db.product_variants, db.stock_reconciliations, db.reconciliation_counts,
    db.stock_adjustments, db.stock_movements, db.product_batches, db.batch_transactions,
  ].map((table) => table.clear()));
  await db.products.bulkAdd([product('a', 10, { is_quick_key: true }), product('b', 3), product('c', 20)]);
});

describe('stock count', () => {
  const start = (scope: 'all' | 'favourites' | 'low' = 'all') => Counts.start({ workspaceId: W, startedBy: 'u1', scope });

  it('contains only the chosen products', async () => {
    const count = await start('low');
    expect((await Counts.getCounts(count.id)).map((l) => l.product_id)).toEqual(['b']);
  });

  it('counts each line once and lets it go back to not counted', async () => {
    const count = await start();
    const line = await lineFor(count.id, 'a');
    await Counts.setCount(line.id, 8, 'u1');
    await Counts.setCount(line.id, 9, 'u1');
    expect((await Counts.getReconciliation(count.id))?.counted_products).toBe(1);
    await Counts.setCount(line.id, null, 'u1');
    expect((await Counts.getReconciliation(count.id))?.counted_products).toBe(0);
    expect((await lineFor(count.id, 'a')).counted_at).toBeUndefined();
  });

  it('adds scans up, by the pack size', async () => {
    const count = await start();
    const line = await lineFor(count.id, 'a');
    await Counts.addScan(line.id, 1, 'u1');
    await Counts.addScan(line.id, 6, 'u1');
    expect((await lineFor(count.id, 'a')).counted_quantity).toBe(7);
  });

  it('keeps the first baseline when a counted line is changed after sales', async () => {
    const count = await start();
    const line = await lineFor(count.id, 'a');
    await Counts.setCount(line.id, 10, 'u1');
    await db.products.update('a', { stock_quantity: 5 }); // sold after counting
    await Counts.addScan(line.id, 1, 'u1'); // one more found in the back room
    expect(await lineFor(count.id, 'a')).toMatchObject({ system_quantity: 10, counted_quantity: 11, variance: 1 });
    await Counts.completeReconciliation(count.id, 'u1');
    expect(await stockOf('a')).toBe(6);
  });

  it('takes a new baseline once the line is cleared', async () => {
    const count = await start();
    const line = await lineFor(count.id, 'a');
    await Counts.setCount(line.id, 10, 'u1');
    await db.products.update('a', { stock_quantity: 5 });
    await Counts.setCount(line.id, null, 'u1');
    await Counts.setCount(line.id, 5, 'u1');
    expect(await lineFor(count.id, 'a')).toMatchObject({ system_quantity: 5, variance: 0 });
  });

  it('applies the difference, keeping sales made during the count', async () => {
    const count = await start();
    await db.products.update('a', { stock_quantity: 9 }); // sold before the shelf was counted
    await Counts.setCount((await lineFor(count.id, 'a')).id, 7, 'u1');
    await db.products.update('a', { stock_quantity: 6 }); // sold afterwards
    await Counts.completeReconciliation(count.id, 'u1');

    expect(await stockOf('a')).toBe(4);
    expect(await stockOf('b')).toBe(3);
    const movements = await db.stock_movements.toArray();
    expect(movements).toHaveLength(1);
    expect(movements[0]).toMatchObject({ quantity_change: -2, reason: 'correction', adjustment_reason: 'counting_error', synced_at: '' });
    expect(await Counts.getReconciliation(count.id)).toMatchObject({ status: 'completed', difference_products: 1, total_variance_value: -1 });
  });
});

describe('batches', () => {
  const receive = (quantity: number, addToStock: boolean) =>
    BatchService.receive({ workspaceId: W, productId: 'a', quantity, cost: 0.4, expiryDate: '2030-01-01', addToStock, userId: 'u1' });

  it('adds a delivery to stock with a movement', async () => {
    await receive(5, true);
    expect(await stockOf('a')).toBe(15);
    expect((await db.stock_movements.toArray())[0]).toMatchObject({ reason: 'restock', quantity_change: 5 });
  });

  it('labels existing stock without changing it, and not more than there is', async () => {
    await receive(8, false);
    expect(await stockOf('a')).toBe(10);
    await expect(receive(3, false)).rejects.toThrow('MORE_THAN_UNBATCHED');
    expect(await db.product_batches.count()).toBe(1);
  });

  it('writes off part of a batch and the same amount of stock', async () => {
    const batch = await receive(5, true);
    await BatchService.writeOff({ batchId: batch.id, quantity: 2, reason: 'expired', userId: 'u1' });
    expect((await db.product_batches.get(batch.id))?.quantity).toBe(3);
    expect(await stockOf('a')).toBe(13);
    const waste = (await db.stock_movements.toArray()).find((m) => m.reason === 'waste');
    expect(waste?.quantity_change).toBe(-2);
    expect((await BatchService.getHistory(batch.id)).map((e) => e.type).sort()).toEqual(['receive', 'waste']);
    await expect(BatchService.writeOff({ batchId: batch.id, quantity: 4, reason: 'other' })).rejects.toThrow('INVALID_QUANTITY');
  });

  it('never takes stock below zero on write off', async () => {
    const batch = await receive(5, true);
    await db.products.update('a', { stock_quantity: 2 });
    await BatchService.writeOff({ batchId: batch.id, quantity: 5, reason: 'expired' });
    expect(await stockOf('a')).toBe(0);
    expect((await db.product_batches.get(batch.id))?.quantity).toBe(0);
  });

  it('does not sell from a batch past its date, even before it is flagged', async () => {
    const old = await BatchService.receive({ workspaceId: W, productId: 'a', quantity: 4, cost: 0.4, expiryDate: '2020-01-01', addToStock: true });
    const good = await receive(4, true);
    expect((await db.product_batches.get(old.id))?.is_expired).toBe(false);
    const result = await BatchService.consumeFromBatches('a', 6);
    expect(result.consumed.map((c) => c.batch_id)).toEqual([good.id]);
    expect(result.shortage).toBe(2);
    expect((await db.product_batches.get(old.id))?.quantity).toBe(4);
  });

  it('is still good on its last day', () => {
    const now = new Date(2026, 11, 22, 23, 30);
    expect(daysToExpiry('2026-12-22', now)).toBe(0);
    expect(daysToExpiry('2026-12-20', now)).toBe(-2);
  });
});

import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../database/dexieDb';
import { BatchService, daysToExpiry } from '../BatchService';
import { StockService } from '../StockService';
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

  it('counts the shelf again when a counted line is typed after sales', async () => {
    const count = await start();
    const line = await lineFor(count.id, 'a');
    await Counts.setCount(line.id, 10, 'u1');
    await db.products.update('a', { stock_quantity: 8 }); // sold after the shelf was counted
    await Counts.setCount(line.id, 8, 'u1'); // the shelf is counted again

    expect(await lineFor(count.id, 'a')).toMatchObject({ system_quantity: 8, counted_quantity: 8, variance: 0, variance_value: 0 });
    await Counts.completeReconciliation(count.id, 'u1');
    expect(await stockOf('a')).toBe(8);
    expect(await db.stock_movements.count()).toBe(0);
  });

  it('keeps the old baseline when a counted line is corrected as a typo after sales', async () => {
    const count = await start();
    const line = await lineFor(count.id, 'a');
    await Counts.setCount(line.id, 10, 'u1');
    await db.products.update('a', { stock_quantity: 5 }); // sold after the shelf was counted
    await Counts.setCount(line.id, 9, 'u1', true); // only the typed number was wrong

    expect(await lineFor(count.id, 'a')).toMatchObject({ system_quantity: 10, counted_quantity: 9, variance: -1, variance_value: -0.5 });
    await Counts.completeReconciliation(count.id, 'u1');
    expect(await stockOf('a')).toBe(4);
    const movements = await db.stock_movements.toArray();
    expect(movements).toHaveLength(1);
    expect(movements[0].quantity_change).toBe(-1);
  });

  it('does not discard a count that was already applied', async () => {
    const count = await start();
    await Counts.setCount((await lineFor(count.id, 'a')).id, 8, 'u1');
    await Counts.completeReconciliation(count.id, 'u1');

    await expect(Counts.cancelReconciliation(count.id)).rejects.toThrow('RECONCILIATION_NOT_IN_PROGRESS');
    expect((await Counts.getReconciliation(count.id))?.status).toBe('completed');
  });

  it('takes a counted shortage out of the batches', async () => {
    const batch = await BatchService.receive({ workspaceId: W, productId: 'a', quantity: 8, cost: 0.4, expiryDate: '2030-01-01', addToStock: false });
    const count = await start();
    await Counts.setCount((await lineFor(count.id, 'a')).id, 6, 'u1');
    await Counts.completeReconciliation(count.id, 'u1');

    expect(await stockOf('a')).toBe(6);
    expect(await db.product_batches.get(batch.id)).toMatchObject({ quantity: 6, is_depleted: false });
    const trimmed = (await BatchService.getHistory(batch.id)).find((e) => e.type === 'adjust');
    expect(trimmed).toMatchObject({ quantity: -2, balance_after: 6, reason: 'counting_error', user_id: 'u1' });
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

  it('keeps real stock when a batch holds more than the stock says', async () => {
    const phantom = await BatchService.addBatch({ workspaceId: W, productId: 'a', quantity: 6, cost: 0.4, expiryDate: '2030-01-01' });
    await db.products.update('a', { stock_quantity: 2 }); // sales passed over the batch
    await BatchService.writeOff({ batchId: phantom.id, quantity: 4, reason: 'expired', userId: 'u1' });
    expect((await db.product_batches.get(phantom.id))?.quantity).toBe(2);
    expect(await stockOf('a')).toBe(2);
    expect(await db.stock_movements.count()).toBe(0);
  });

  it('takes only what the batches still hold beyond the stock', async () => {
    const phantom = await BatchService.addBatch({ workspaceId: W, productId: 'a', quantity: 6, cost: 0.4 });
    await db.products.update('a', { stock_quantity: 2 });
    await BatchService.writeOff({ batchId: phantom.id, quantity: 5, reason: 'expired' });
    expect((await db.product_batches.get(phantom.id))?.quantity).toBe(1);
    expect(await stockOf('a')).toBe(1);
    expect((await db.stock_movements.toArray())[0]).toMatchObject({ quantity_change: -1, reason: 'waste' });
  });

  it('takes lowered stock out of the batches, soonest expiry first', async () => {
    const soon = await BatchService.receive({ workspaceId: W, productId: 'a', quantity: 3, cost: 0.4, expiryDate: '2030-01-01', addToStock: false });
    const later = await BatchService.receive({ workspaceId: W, productId: 'a', quantity: 4, cost: 0.4, expiryDate: '2031-01-01', addToStock: false });
    const undated = await BatchService.receive({ workspaceId: W, productId: 'a', quantity: 2, cost: 0.4, addToStock: false });

    expect(await StockService.adjustStock({ productId: 'a', setTo: 5, reason: 'counting_error', userId: 'u1' })).toBe(5);

    expect(await stockOf('a')).toBe(5);
    expect(await db.product_batches.get(soon.id)).toMatchObject({ quantity: 0, is_depleted: true });
    expect(await db.product_batches.get(later.id)).toMatchObject({ quantity: 3, is_depleted: false });
    expect(await db.product_batches.get(undated.id)).toMatchObject({ quantity: 2, is_depleted: false });

    const trims = (await db.batch_transactions.toArray()).filter((t) => t.type === 'adjust');
    expect(trims).toHaveLength(2);
    expect((await BatchService.getHistory(soon.id)).find((e) => e.type === 'adjust'))
      .toMatchObject({ quantity: -3, balance_after: 0, reason: 'counting_error', user_id: 'u1', _synced: false, _dirty: true });
    expect((await BatchService.getHistory(later.id)).find((e) => e.type === 'adjust')).toMatchObject({ quantity: -1, balance_after: 3 });
    expect((await BatchService.getHistory(undated.id)).find((e) => e.type === 'adjust')).toBeUndefined();
  });

  it('leaves the batches alone when stock goes up or belongs to a variant', async () => {
    const batch = await BatchService.receive({ workspaceId: W, productId: 'a', quantity: 5, cost: 0.4, addToStock: false });
    await StockService.adjustStock({ productId: 'a', quantityChange: 3, movement: 'restock' });
    expect(await stockOf('a')).toBe(13);
    expect((await db.product_batches.get(batch.id))?.quantity).toBe(5);

    await db.product_variants.add({
      id: 'v1', workspace_id: W, product_id: 'a', name: 'Large', attributes: {}, stock_quantity: 4, cost_price: 0.4, sale_price: 1,
      min_stock_level: 1, is_active: true,
    });
    await StockService.adjustStock({ productId: 'a', variantId: 'v1', setTo: 1, reason: 'counting_error' });
    expect((await db.product_variants.get('v1'))?.stock_quantity).toBe(1);
    expect((await db.product_batches.get(batch.id))?.quantity).toBe(5);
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

  it('keeps weighed quantities exact when selling from batches', async () => {
    const batch = await BatchService.receive({ workspaceId: W, productId: 'a', quantity: 0.3, cost: 0.4, expiryDate: '2030-01-01', addToStock: true });

    const first = await BatchService.consumeFromBatches('a', 0.1);
    expect(first.shortage).toBe(0);
    expect((await db.product_batches.get(batch.id))?.quantity).toBe(0.2);

    const second = await BatchService.consumeFromBatches('a', 0.2);
    expect(second.shortage).toBe(0);
    expect((await db.product_batches.get(batch.id))?.quantity).toBe(0);
    expect((await BatchService.getHistory(batch.id)).find((e) => e.type === 'sell')).toMatchObject({ balance_after: 0 });
  });

  it('does not sell from a deleted batch', async () => {
    const batch = await receive(5, true);
    await db.product_batches.update(batch.id, { _deleted: true });

    const result = await BatchService.consumeFromBatches('a', 3);
    expect(result.consumed).toEqual([]);
    expect(result.shortage).toBe(3);
    expect((await db.product_batches.get(batch.id))?.quantity).toBe(5);
    expect(await db.batch_transactions.where('batch_id').equals(batch.id).count()).toBe(1);
  });

  it('is still good on its last day', () => {
    const now = new Date(2026, 11, 22, 23, 30);
    expect(daysToExpiry('2026-12-22', now)).toBe(0);
    expect(daysToExpiry('2026-12-20', now)).toBe(-2);
  });
});

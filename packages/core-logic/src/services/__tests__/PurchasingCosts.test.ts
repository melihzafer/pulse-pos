import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, LocalProduct, LocalProductVariant } from '../../database/dexieDb';
import { PurchaseOrderService } from '../PurchaseOrderService';
import { SupplierService } from '../SupplierService';

const WS = 'default-workspace';
const product = (id: string, over: Partial<LocalProduct> = {}): LocalProduct => ({
  id, workspace_id: WS, name: id, cost_price: 1, sale_price: 2, stock_quantity: 0, min_stock_level: 5,
  is_quick_key: false, age_restricted: false, ...over,
});
const variant = (id: string, over: Partial<LocalProductVariant> = {}): LocalProductVariant => ({
  id, workspace_id: WS, product_id: 'soda', sku: id, name: id, attributes: {}, cost_price: 0.4, sale_price: 1,
  stock_quantity: 2, min_stock_level: 5, is_active: true, created_at: '2026-01-01T00:00:00.000Z', ...over,
});
const newSupplier = () =>
  SupplierService.createSupplier(WS, { name: 'Drinks', payment_terms: 'net30', lead_time_days: 1, is_active: true });
const order = (supplierId: string, productId: string, quantityOrdered: number, unitCost: number) =>
  PurchaseOrderService.createPurchaseOrder(WS, { supplierId, status: 'sent', items: [{ productId, quantityOrdered, unitCost }] });

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.products.bulkAdd([product('cup'), product('soda')]);
  await db.product_variants.bulkAdd([variant('zero'), variant('lemon', { stock_quantity: 20 })]);
});

describe('unit costs below a cent', () => {
  it('keeps four decimals and rounds only the line', async () => {
    const supplier = await newSupplier();
    const { po, items } = await order(supplier.id, 'cup', 1000, 0.125);
    expect([po.subtotal, po.total, items[0].unit_cost, items[0].total_cost]).toEqual([125, 125, 0.125, 125]);
    const link = await SupplierService.linkProductToSupplier('cup', supplier.id, { cost_price: 0.125 });
    expect(link.cost_price).toBe(0.125);
    await PurchaseOrderService.receiveItems(po.id, [{ itemId: items[0].id, quantityReceived: 1000 }]);
    expect((await db.products.get('cup'))?.cost_price).toBe(0.125);
  });
});

describe('products with variants', () => {
  it('receives onto the variant, never the parent, and makes no batch', async () => {
    const { po, items } = await order((await newSupplier()).id, 'soda', 24, 0.5);
    const line = { itemId: items[0].id, quantityReceived: 24, batchNumber: 'B-9' };
    await expect(PurchaseOrderService.receiveItems(po.id, [line])).rejects.toThrow('VARIANT_REQUIRED');

    await PurchaseOrderService.receiveItems(po.id, [
      { ...line, variantId: 'zero', quantityReceived: 18 },
      { ...line, variantId: 'lemon', quantityReceived: 6 },
    ]);
    expect((await db.products.get('soda'))?.stock_quantity).toBe(0);
    expect((await db.product_variants.get('zero'))?.stock_quantity).toBe(20);
    expect((await db.product_variants.get('lemon'))?.stock_quantity).toBe(26);
    expect((await db.product_variants.get('zero'))?.cost_price).toBe(0.5);
    expect(await db.product_batches.count()).toBe(0);
    expect((await db.stock_movements.toArray()).map((m) => m.quantity_change).sort()).toEqual([18, 6].sort());
    expect((await db.purchase_orders.get(po.id))?.status).toBe('received');
  });

  it('suggests from the variants that are low', async () => {
    const supplier = await newSupplier();
    await SupplierService.linkProductToSupplier('soda', supplier.id, { cost_price: 0.5 });
    const [suggestion] = await PurchaseOrderService.getLowStockProducts(WS, supplier.id);
    // Only "zero" is low: twice its minimum, less the two on the shelf
    expect(suggestion.suggestedQuantity).toBe(8);
  });
});

import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, LocalProduct } from '../../database/dexieDb';
import { PurchaseOrderService, purchaseOrderState, splitOrderNotes } from '../PurchaseOrderService';
import { SupplierService } from '../SupplierService';

const WS = 'default-workspace';
const product = (id: string, over: Partial<LocalProduct> = {}): LocalProduct => ({
  id, workspace_id: WS, name: id, cost_price: 1, sale_price: 2, stock_quantity: 4, min_stock_level: 5,
  is_quick_key: false, age_restricted: false, ...over,
});

const newSupplier = (name = 'Fresh Farm') =>
  SupplierService.createSupplier(WS, { name, payment_terms: 'net30', lead_time_days: 3, is_active: true });

const order = async (supplierId: string, over: Partial<Parameters<typeof PurchaseOrderService.createPurchaseOrder>[1]> = {}) =>
  PurchaseOrderService.createPurchaseOrder(WS, {
    supplierId, status: 'sent',
    items: [{ productId: 'milk', quantityOrdered: 10, unitCost: 1.15 }, { productId: 'bread', quantityOrdered: 4, unitCost: 0 }],
    ...over,
  });

beforeEach(async () => {
  await db.delete();
  await db.open();
  await db.products.bulkAdd([product('milk'), product('bread', { cost_price: 0.5 })]);
});

describe('purchase orders', () => {
  it('stores VAT and shipping as typed', async () => {
    const supplier = await newSupplier();
    const { po } = await order(supplier.id, { tax: 2.3, shipping: 15 });
    expect([po.subtotal, po.tax, po.shipping, po.total]).toEqual([11.5, 2.3, 15, 28.8]);
    expect(po.po_number).toBe('PO-001');
    expect((await order(supplier.id)).po.po_number).toBe('PO-002');
  });

  it('receives in parts, with batches, without counting stock twice', async () => {
    const supplier = await newSupplier();
    const { po, items } = await order(supplier.id, { notes: 'Ring the bell' });
    await PurchaseOrderService.receiveItems(po.id, [
      { itemId: items[0].id, quantityReceived: 6, batchNumber: 'B-1', expiryDate: '2027-01-10T12:00:00.000Z' },
      { itemId: items[1].id, quantityReceived: 4 },
    ], { note: 'One crate wet' });

    expect((await db.products.get('milk'))?.stock_quantity).toBe(10);
    expect((await db.products.get('milk'))?.cost_price).toBe(1.15);
    // Free goods leave the cost price alone
    expect((await db.products.get('bread'))?.cost_price).toBe(0.5);
    const batches = await db.product_batches.toArray();
    expect(batches).toHaveLength(1);
    expect(batches[0]).toMatchObject({ product_id: 'milk', quantity: 6, batch_number: 'B-1', supplier_id: supplier.id });
    const movements = await db.stock_movements.toArray();
    expect(movements.map((m) => [m.reason, m.reference_id])).toEqual([['restock', po.id], ['restock', po.id]]);

    const partial = await db.purchase_orders.get(po.id);
    expect(partial?.status).toBe('confirmed');
    expect(splitOrderNotes(partial?.notes)).toEqual({ order: 'Ring the bell', received: ['One crate wet'] });
    await expect(PurchaseOrderService.cancelPurchaseOrder(po.id)).rejects.toThrow('BAD_TRANSITION');

    await PurchaseOrderService.receiveItems(po.id, [{ itemId: items[0].id, quantityReceived: 4 }], { updateCost: false });
    expect((await db.purchase_orders.get(po.id))?.status).toBe('received');
    expect((await db.products.get('milk'))?.stock_quantity).toBe(14);
  });

  it('refuses to mark an order received without receiving any goods', async () => {
    const { po } = await order((await newSupplier()).id);
    await expect(PurchaseOrderService.updatePOStatus(po.id, 'received')).rejects.toThrow('BAD_TRANSITION');
    expect((await db.purchase_orders.get(po.id))?.status).toBe('sent');
  });

  it('refuses to cancel through updatePOStatus after goods arrived', async () => {
    const { po, items } = await order((await newSupplier()).id);
    await PurchaseOrderService.receiveItems(po.id, [{ itemId: items[0].id, quantityReceived: 2 }]);
    await expect(PurchaseOrderService.updatePOStatus(po.id, 'cancelled')).rejects.toThrow('BAD_TRANSITION');
    expect((await db.purchase_orders.get(po.id))?.status).toBe('confirmed');
  });

  it('does not book stock into a product deleted after ordering', async () => {
    const { po, items } = await order((await newSupplier()).id);
    await db.products.update('milk', { _deleted: true });
    await PurchaseOrderService.receiveItems(po.id, [{ itemId: items[0].id, quantityReceived: 5, batchNumber: 'B-1' }], { updateCost: true });

    expect((await db.products.get('milk'))?.stock_quantity).toBe(4);
    expect((await db.products.get('milk'))?.cost_price).toBe(1);
    expect(await db.stock_movements.count()).toBe(0);
    expect(await db.product_batches.count()).toBe(0);
    expect((await db.purchase_order_items.get(items[0].id))?.quantity_received).toBe(5);
  });

  it('writes nothing when one line is wrong', async () => {
    const { po, items } = await order((await newSupplier()).id);
    await expect(PurchaseOrderService.receiveItems(po.id, [
      { itemId: items[0].id, quantityReceived: 5 },
      { itemId: items[1].id, quantityReceived: 9 },
    ])).rejects.toThrow('OVER_RECEIVE');
    expect((await db.products.get('milk'))?.stock_quantity).toBe(4);
    expect(await db.stock_movements.count()).toBe(0);
    expect((await db.purchase_order_items.get(items[0].id))?.quantity_received).toBe(0);
  });

  it('only edits, deletes and receives where that makes sense', async () => {
    const supplier = await newSupplier();
    const { po } = await order(supplier.id, { status: 'draft' });
    await expect(PurchaseOrderService.receiveItems(po.id, [])).rejects.toThrow('ORDER_NOT_OPEN');
    await PurchaseOrderService.updateDraft(po.id, { supplierId: supplier.id, status: 'sent', items: [{ productId: 'milk', quantityOrdered: 2, unitCost: 3 }] });
    expect((await PurchaseOrderService.getPOItemsWithProducts(po.id)).map((r) => r.item.quantity_ordered)).toEqual([2]);
    await expect(PurchaseOrderService.deletePurchaseOrder(po.id)).rejects.toThrow('NOT_DRAFT');
    await expect(PurchaseOrderService.closePurchaseOrder(po.id)).rejects.toThrow('NOTHING_RECEIVED');
    await PurchaseOrderService.updatePOStatus(po.id, 'confirmed');
    await PurchaseOrderService.cancelPurchaseOrder(po.id);
    await expect(PurchaseOrderService.updatePOStatus(po.id, 'sent')).rejects.toThrow('BAD_TRANSITION');
  });

  it('suggests what is missing for that supplier, less what is on the way', async () => {
    const supplier = await newSupplier();
    await SupplierService.linkProductToSupplier('milk', supplier.id, { cost_price: 1, is_preferred: true, min_order_quantity: 1 });
    expect((await PurchaseOrderService.getLowStockProducts(WS, supplier.id)).map((s) => [s.product.id, s.suggestedQuantity])).toEqual([['milk', 6]]);
    await order(supplier.id, { items: [{ productId: 'milk', quantityOrdered: 4, unitCost: 1 }] });
    expect((await PurchaseOrderService.getLowStockProducts(WS, supplier.id))[0].suggestedQuantity).toBe(2);
  });

  it('reads the old status words', () => {
    expect(['ordered', 'partial', 'nonsense'].map(purchaseOrderState)).toEqual(['sent', 'confirmed', 'unknown']);
  });
});

describe('suppliers', () => {
  it('deactivates with a flag and counts only received orders as spent', async () => {
    const supplier = await newSupplier();
    const { po, items } = await order(supplier.id);
    await order(supplier.id, { status: 'draft' });
    expect(await SupplierService.getSupplierStats(supplier.id)).toMatchObject({ totalPurchaseOrders: 2, openOrders: 1, totalSpend: 0 });

    await PurchaseOrderService.receiveItems(po.id, [{ itemId: items[0].id, quantityReceived: 2 }]);
    await PurchaseOrderService.closePurchaseOrder(po.id);
    expect((await SupplierService.getSupplierStats(supplier.id)).totalSpend).toBe(2.3);

    await SupplierService.deactivateSupplier(supplier.id);
    expect((await db.suppliers.get(supplier.id))?._deleted).toBeFalsy();
    expect(await SupplierService.getSuppliers(WS, { activeOnly: true })).toHaveLength(0);
    expect(await SupplierService.getSuppliers(WS)).toHaveLength(1);
    await expect(SupplierService.deleteSupplier(supplier.id)).rejects.toThrow('SUPPLIER_IN_USE');
  });

  it('brings back suppliers that the old deactivate had hidden', async () => {
    const supplier = await newSupplier();
    await order(supplier.id);
    await db.suppliers.update(supplier.id, { is_active: false, _deleted: true });
    expect((await SupplierService.getSuppliers(WS))[0]).toMatchObject({ id: supplier.id, is_active: false });
    await SupplierService.reactivateSupplier(supplier.id);
    expect(await SupplierService.getSuppliers(WS, { activeOnly: true })).toHaveLength(1);
  });

  it('deletes an unused supplier and keeps one preferred supplier per product', async () => {
    const first = await newSupplier();
    const second = await newSupplier('Other');
    await SupplierService.linkProductToSupplier('milk', first.id, { cost_price: 1, is_preferred: true, min_order_quantity: 1 });
    await SupplierService.linkProductToSupplier('milk', second.id, { cost_price: 2, is_preferred: true, min_order_quantity: 1 });
    await SupplierService.linkProductToSupplier('milk', second.id, { cost_price: 3, is_preferred: true, min_order_quantity: 1 });
    const links = await db.product_suppliers.toArray();
    expect(links).toHaveLength(2);
    expect(links.filter((l) => l.is_preferred).map((l) => l.cost_price)).toEqual([3]);

    const unused = await newSupplier('Unused');
    await SupplierService.deleteSupplier(unused.id);
    expect(await SupplierService.getSuppliers(WS)).toHaveLength(2);
  });
});

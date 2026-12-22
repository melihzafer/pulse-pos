import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

// The settings store saves itself; Node has no localStorage. Hoisted, so it runs before the imports.
vi.hoisted(() => {
  const values = new Map<string, string>();
  Object.assign(globalThis, {
    localStorage: {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
      removeItem: (key: string) => void values.delete(key),
    },
  });
});

import { db } from '../../database/dexieDb';
import { useSettingsStore } from '../../store/settingsStore';
import { LocationService } from '../LocationService';
import { StockTransferService } from '../StockTransferService';

const WS = 'ws-1';
let main: string;
let kiosk: string;
let depot: string;

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  main = (await LocationService.saveLocation(WS, { name: 'Main' })).id;
  await db.locations.update(main, { created_at: '2020-01-01T00:00:00.000Z' });
  kiosk = (await LocationService.saveLocation(WS, { name: 'Kiosk' })).id;
  depot = (await LocationService.saveLocation(WS, { name: 'Depot' })).id;
  useSettingsStore.setState({ locationId: main, workspaceId: WS });
  await db.products.bulkAdd([
    { id: 'milk', workspace_id: WS, name: 'Milk', barcode: '111', cost_price: 1, sale_price: 2, stock_quantity: 10 },
    { id: 'shirt', workspace_id: WS, name: 'Shirt', cost_price: 3, sale_price: 9, stock_quantity: 0 },
  ] as never[]);
  await db.product_variants.add({ id: 'xl', workspace_id: WS, product_id: 'shirt', name: 'XL', stock_quantity: 4, is_active: true, cost_price: 3, sale_price: 9, attributes: {}, min_stock_level: 0 } as never);
});

const shelf = async (id = 'milk') => (await db.products.get(id))?.stock_quantity;
const at = async (location: string, key = 'milk') =>
  (await StockTransferService.getStock(WS, location)).find((l) => l.key === key)?.quantity;
/** Everything the business owns, wherever it is, goods on the way included */
async function owned(): Promise<number> {
  const products = await db.products.toArray();
  const variants = await db.product_variants.toArray();
  const elsewhere = await db.location_stock.toArray();
  const transfers = await db.stock_transfers.filter((t) => t.status === 'shipped').toArray();
  const travelling = (await db.stock_transfer_items.toArray()).filter((i) => transfers.some((t) => t.id === i.transfer_id));
  return [
    ...products.map((p) => p.stock_quantity), ...variants.map((v) => v.stock_quantity),
    ...elsewhere.map((r) => r.quantity), ...travelling.map((i) => i.quantity_approved),
  ].reduce((a, b) => a + b, 0);
}
const create = (quantity: number, extra: Partial<Parameters<typeof StockTransferService.createTransfer>[0]> = {}) =>
  StockTransferService.createTransfer({
    workspaceId: WS, fromLocationId: main, toLocationId: kiosk, userId: 'u1', items: [{ productId: 'milk', quantity }], ...extra,
  });

describe('StockTransferService', () => {
  it('moves nothing until the transfer is sent, then moves it once', async () => {
    const transfer = await create(3);
    expect(transfer.transfer_number).toBe('TRF-001');
    expect(await shelf()).toBe(10);
    expect(await db.stock_movements.count()).toBe(0);

    await StockTransferService.sendTransfer(transfer.id, 'u1');
    expect(await shelf()).toBe(7);
    expect(await at(kiosk)).toBe(0);
    expect(await owned()).toBe(14);
    await expect(StockTransferService.sendTransfer(transfer.id, 'u1')).rejects.toThrow('WRONG_STATUS');
    expect(await shelf()).toBe(7);
    expect(await db.stock_movements.toArray()).toMatchObject([{ location_id: main, quantity_change: -3, reference_id: transfer.id }]);
  });

  it('books the goods in at the receiver, and brings them back again', async () => {
    const out = await create(4, { send: true });
    await StockTransferService.receiveTransfer(out.id, 'u1');
    expect([await shelf(), await at(kiosk), await owned()]).toEqual([6, 4, 14]);
    await expect(StockTransferService.receiveTransfer(out.id, 'u1')).rejects.toThrow('WRONG_STATUS');

    const back = await create(1, { fromLocationId: kiosk, toLocationId: main, send: true });
    await StockTransferService.receiveTransfer(back.id, 'u1');
    expect([await shelf(), await at(kiosk), await owned()]).toEqual([7, 3, 14]);
    expect(back.transfer_number).toBe('TRF-002');
  });

  it('writes off only what did not arrive', async () => {
    const transfer = await create(5, { send: true });
    const [item] = transfer.items;
    await expect(StockTransferService.receiveTransfer(transfer.id, 'u1', { [item.id]: 6 })).rejects.toThrow('INVALID_QUANTITY');
    await StockTransferService.receiveTransfer(transfer.id, 'u1', { [item.id]: 3 });
    expect([await shelf(), await at(kiosk), await owned()]).toEqual([5, 3, 12]);
    expect((await db.stock_transfer_items.get(item.id))?.quantity_received).toBe(3);
  });

  it('sends goods on the way back when cancelled, and nothing when not yet sent', async () => {
    const waiting = await create(2);
    await StockTransferService.cancelTransfer(waiting.id, 'u1');
    expect(await db.stock_movements.count()).toBe(0);

    const sent = await create(2, { send: true });
    await StockTransferService.cancelTransfer(sent.id, 'u1');
    expect([await shelf(), await owned()]).toEqual([10, 14]);
    await expect(StockTransferService.cancelTransfer(sent.id, 'u1')).rejects.toThrow('WRONG_STATUS');
    expect(await shelf()).toBe(10);
  });

  it('refuses more than is there, and leaves nothing behind', async () => {
    await expect(create(11)).rejects.toThrow('NOT_ENOUGH_STOCK');
    await expect(create(0)).rejects.toThrow('INVALID_QUANTITY');
    await expect(create(1, { toLocationId: main })).rejects.toThrow('SAME_LOCATION');
    await expect(create(1, { fromLocationId: depot })).rejects.toThrow('NOT_ENOUGH_STOCK');
    expect(await db.stock_transfers.count()).toBe(0);

    // Sold in the meantime: sending fails as a whole
    const transfer = await create(8);
    await db.products.update('milk', { stock_quantity: 5 });
    await expect(StockTransferService.sendTransfer(transfer.id, 'u1')).rejects.toThrow('NOT_ENOUGH_STOCK');
    expect([await shelf(), await db.stock_movements.count()]).toEqual([5, 0]);
    await expect(create(9, { send: true })).rejects.toThrow('NOT_ENOUGH_STOCK');
    expect(await db.stock_transfers.count()).toBe(1);
  });

  it('gives different numbers to transfers made at the same time', async () => {
    const made = await Promise.all([create(1), create(1), create(1)]);
    expect(made.map((t) => t.transfer_number).sort()).toEqual(['TRF-001', 'TRF-002', 'TRF-003']);
  });

  it('moves variants by their own stock', async () => {
    const transfer = await create(1, { items: [{ productId: 'shirt', variantId: 'xl', quantity: 3 }], send: true });
    await StockTransferService.receiveTransfer(transfer.id, 'u1');
    expect((await db.product_variants.get('xl'))?.stock_quantity).toBe(1);
    expect(await at(kiosk, 'shirt:xl')).toBe(3);
    expect(await shelf('shirt')).toBe(0);
  });

  it('does not book goods into a product deleted while on the way', async () => {
    const transfer = await create(4, { send: true });
    await db.products.update('milk', { _deleted: true });
    await StockTransferService.receiveTransfer(transfer.id, 'u1');

    expect(await db.location_stock.where('location_id').equals(kiosk).count()).toBe(0);
    expect((await db.stock_movements.toArray()).map((m) => m.quantity_change)).toEqual([-4]);
    expect((await db.stock_transfers.get(transfer.id))?.status).toBe('received');
    expect((await db.stock_transfer_items.get(transfer.items[0].id))?.quantity_received).toBe(4);
  });

  it('does not book goods into a variant deleted while on the way', async () => {
    const transfer = await StockTransferService.createTransfer({
      workspaceId: WS, fromLocationId: main, toLocationId: kiosk, userId: 'u1',
      items: [{ productId: 'shirt', variantId: 'xl', quantity: 2 }], send: true,
    });
    await db.product_variants.update('xl', { _deleted: true });
    await StockTransferService.receiveTransfer(transfer.id, 'u1');

    expect(await db.location_stock.where('location_id').equals(kiosk).count()).toBe(0);
    expect((await db.stock_movements.toArray()).map((m) => m.quantity_change)).toEqual([-2]);
    expect((await db.product_variants.get('xl'))?.stock_quantity).toBe(2);
  });

  it('swaps the shelf when the computer moves to another shop', async () => {
    const transfer = await create(4, { send: true });
    await StockTransferService.receiveTransfer(transfer.id, 'u1');

    await StockTransferService.switchShelf(WS, kiosk);
    expect([await shelf(), await at(main), await at(kiosk), await owned()]).toEqual([4, 6, 4, 14]);
    await StockTransferService.switchShelf(WS, main);
    expect([await shelf(), await at(kiosk), await owned()]).toEqual([6, 4, 14]);
  });

  it('keeps the numbers with the computer while no other shop has stock', async () => {
    await StockTransferService.switchShelf(WS, kiosk);
    expect([await shelf(), await at(main), await db.location_stock.count()]).toEqual([10, 0, 0]);
    expect((await db.products.get('milk'))?.location_id).toBe(kiosk);
  });
});

describe('LocationService', () => {
  it('asks for a name of its own', async () => {
    await expect(LocationService.saveLocation(WS, { name: '   ' })).rejects.toThrow('NAME_REQUIRED');
    await expect(LocationService.saveLocation(WS, { name: ' kiosk ' })).rejects.toThrow('NAME_TAKEN');
    await expect(LocationService.saveLocation(WS, { id: kiosk, name: 'Kiosk', phone: '1' })).resolves.toMatchObject({ currency: 'EUR', phone: '1' });
  });

  it('keeps a location that is still needed', async () => {
    await expect(LocationService.deactivateLocation(WS, main, main)).rejects.toThrow('THIS_TILL');
    const transfer = await create(1);
    await expect(LocationService.deactivateLocation(WS, kiosk, main)).rejects.toThrow('HAS_OPEN_TRANSFERS');
    await StockTransferService.sendTransfer(transfer.id, 'u1');
    await StockTransferService.receiveTransfer(transfer.id, 'u1');
    await expect(LocationService.deactivateLocation(WS, kiosk, main)).rejects.toThrow('HAS_STOCK');
    await LocationService.deactivateLocation(WS, depot, main);
    expect((await LocationService.getAllLocations(WS)).map((l) => l.name)).toEqual(['Main', 'Kiosk']);
    await LocationService.activateLocation(depot);
    expect(await LocationService.getAllLocations(WS)).toHaveLength(3);
  });

  it('works out sales, VAT, refunds and cost per location', async () => {
    const day = '2026-03-10T10:00:00.000Z';
    const line = { id: 'l1', sale_id: 's1', product_id: 'milk', product_name_snapshot: 'Milk', cost_snapshot: 1, price_snapshot: 6, quantity: 2 };
    await db.sales.bulkAdd([
      { id: 's1', workspace_id: WS, location_id: kiosk, total_amount: 12, tax_amount: 2, payment_method: 'cash', status: 'completed', created_at: day, items: [line] },
      // Older sale without a location, and one that was voided
      { id: 's2', workspace_id: WS, total_amount: 6, payment_method: 'cash', status: 'completed', created_at: day, items: [] },
      { id: 's3', workspace_id: WS, location_id: kiosk, total_amount: 99, payment_method: 'cash', status: 'void', created_at: day, items: [] },
    ] as never[]);
    await db.sale_items.add(line as never);
    await db.returns.add({ id: 'r1', workspace_id: WS, location_id: kiosk, original_sale_id: 's1', status: 'completed', total_refund: 6, tax_amount: 1, created_at: day } as never);
    await db.return_items.add({ id: 'ri1', return_id: 'r1', original_sale_item_id: 'l1', restock: true, quantity_returned: 1 } as never);

    const figures = await LocationService.getFigures(WS, new Date('2026-03-01'), new Date('2026-03-31'));
    const of = (id: string) => figures.find((f) => f.location.id === id);
    expect(of(kiosk)).toMatchObject({ salesCount: 1, sales: 12, refunds: 6, tax: 1, netRevenue: 5, cost: 1, profit: 4 });
    expect(of(main)).toMatchObject({ salesCount: 1, sales: 6, tax: 1, netRevenue: 5 });
    expect(of(depot)).toMatchObject({ salesCount: 0, sales: 0 });
  });
});

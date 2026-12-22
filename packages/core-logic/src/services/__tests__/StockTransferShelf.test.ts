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
import { BatchService } from '../BatchService';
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

describe('StockTransferService shelves and batches', () => {
  const send = async (quantity: number) => create(quantity, { send: true });
  const deliver = async (quantity: number) => {
    const transfer = await send(quantity);
    await StockTransferService.receiveTransfer(transfer.id, 'u1');
  };
  const addBatch = (quantity: number, number = 'L1', expiry = '2099-01-01') => BatchService.addBatch({
    workspaceId: WS, productId: 'milk', locationId: main, batchNumber: number, expiryDate: expiry, quantity, cost: 1,
  });
  const inBatch = async (id: string) => (await db.product_batches.get(id))?.quantity;

  it('keeps the shops apart after one has sold out', async () => {
    await deliver(4);
    await StockTransferService.switchShelf(WS, kiosk);
    await db.products.update('milk', { stock_quantity: 0 });
    await db.product_variants.update('xl', { stock_quantity: 0 });

    await StockTransferService.switchShelf(WS, main);
    expect([await shelf(), await at(kiosk)]).toEqual([6, 0]);
    await StockTransferService.switchShelf(WS, kiosk);
    expect([await shelf(), await at(main)]).toEqual([0, 6]);
    await StockTransferService.switchShelf(WS, depot);
    expect([await shelf(), await at(main), await at(kiosk), await owned()]).toEqual([0, 6, 0, 10]);
  });

  it('puts the units back into their batches when a sent transfer is cancelled', async () => {
    const early = await addBatch(3, 'A', '2098-01-01');
    const late = await addBatch(4, 'B');
    const transfer = await send(5);
    expect([await inBatch(early.id), await inBatch(late.id)]).toEqual([0, 2]);

    await StockTransferService.cancelTransfer(transfer.id, 'u1');
    expect([await inBatch(early.id), await inBatch(late.id), await shelf()]).toEqual([3, 4, 10]);
    expect((await db.product_batches.get(early.id))?.is_depleted).toBe(false);
  });

  it('takes batches along to the other shop and back', async () => {
    const batch = await addBatch(10);
    await deliver(4);
    expect(await inBatch(batch.id)).toBe(6);

    await StockTransferService.switchShelf(WS, kiosk);
    expect([await shelf(), await inBatch(batch.id)]).toEqual([4, 4]);
    expect((await db.product_batches.get(batch.id))?.location_id).toBe(kiosk);
    await StockTransferService.switchShelf(WS, main);
    expect([await shelf(), await inBatch(batch.id)]).toEqual([6, 6]);

    const back = await create(3, { fromLocationId: kiosk, toLocationId: main, send: true });
    await StockTransferService.receiveTransfer(back.id, 'u1');
    expect([await shelf(), await inBatch(batch.id)]).toEqual([9, 9]);
    expect((await db.location_stock.get(`${kiosk}:milk:`))?.batches).toEqual([{ batch_id: batch.id, quantity: 1 }]);
  });

  it('loses the batch units only of goods that did not arrive', async () => {
    const batch = await addBatch(10);
    const transfer = await send(4);
    await StockTransferService.receiveTransfer(transfer.id, 'u1', { [transfer.items[0].id]: 1 });
    await StockTransferService.switchShelf(WS, kiosk);
    expect([await shelf(), await inBatch(batch.id)]).toEqual([1, 1]);
  });

  it('moves unassigned, hidden and deleted stock with its shop', async () => {
    await db.products.update('shirt', { stock_quantity: 7 });
    await db.product_variants.add({ id: 'old', workspace_id: WS, product_id: 'shirt', name: 'Old', stock_quantity: 2, is_active: false } as never);
    await db.products.add({ id: 'gone', workspace_id: WS, name: 'Gone', stock_quantity: 3, _deleted: true } as never);
    await deliver(1);

    await StockTransferService.switchShelf(WS, kiosk);
    expect([await shelf(), await shelf('shirt'), await shelf('gone')]).toEqual([1, 0, 0]);
    expect((await db.product_variants.get('old'))?.stock_quantity).toBe(0);
    await StockTransferService.switchShelf(WS, main);
    expect([await shelf(), await shelf('shirt'), await shelf('gone')]).toEqual([9, 7, 3]);
    expect((await db.product_variants.get('old'))?.stock_quantity).toBe(2);
  });

  it('lets a location close when only hidden products are left there', async () => {
    await deliver(1);
    await db.products.update('milk', { _deleted: true });
    await expect(LocationService.deactivateLocation(WS, kiosk, main)).resolves.toBeUndefined();
  });
});

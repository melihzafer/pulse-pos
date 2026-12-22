import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import { beforeEach, describe, expect, it } from 'vitest';
import { db, PulseDatabase } from '../../database/dexieDb';
import { DEFAULT_WORKSPACE_ID, PLACEHOLDER_WORKSPACE_ID } from '../../database/workspace';
import { DemoDataService } from '../DemoDataService';
import { LegacyImportService } from '../LegacyImportService';

/** Same layout as RxDB's Dexie storage: one database per collection and schema version. */
async function writeOld(collection: string, version: number, docs: any[]) {
  const old = new Dexie(`rxdb-dexie-pulse_pos_db--${version}--${collection}`);
  old.version(1).stores({ docs: 'id', changes: '++sequence, id', attachments: 'id' });
  await old.table('docs').bulkAdd(docs);
  old.close();
  return old.name;
}
const oldProduct = (id: string, over = {}) => ({
  id, workspace_id: PLACEHOLDER_WORKSPACE_ID, name: id, sale_price: 1.5, cost_price: 1, stock_quantity: 7,
  updated_at: '2026-01-01T00:00:00.000Z', _deleted: '0', _meta: { lwt: 1 }, _rev: '1-a', _attachments: {}, ...over,
});

beforeEach(async () => {
  for (const name of await Dexie.getDatabaseNames()) if (name !== 'PulseDB') await Dexie.delete(name);
  await db.delete();
  await db.open();
});

describe('demo data', () => {
  it('fills an empty database and creates no accounts', async () => {
    expect(await DemoDataService.seed('ws')).toEqual({ products: 22, customers: 5 });
    expect(await db.products.where('workspace_id').equals('ws').count()).toBe(22);
    expect((await db.cashiers.count()) + (await db.users.count())).toBe(0);
  });

  it('never changes existing data', async () => {
    await DemoDataService.seed('ws');
    const [first] = await db.products.toArray();
    await db.products.clear();
    await db.products.add({ ...first!, name: 'My own product', stock_quantity: 3 });
    expect(await DemoDataService.seed('ws')).toEqual({ products: 0, customers: 0 });
    expect(await db.products.toArray()).toMatchObject([{ name: 'My own product', stock_quantity: 3 }]);
  });
});

describe('import from the old RxDB database', () => {
  it('copies live rows once and leaves the old database alone', async () => {
    const name = await writeOld('products', 1, [
      oldProduct('a'), oldProduct('b', { sale_price: undefined, priceCents: 250 }), oldProduct('gone', { _deleted: '1' }),
    ]);
    await writeOld('customers', 0, [{ id: 'c', name: 'Ann', loyalty_points: 9, credit_balance: 5, _deleted: false }]);

    expect(await LegacyImportService.importFromRxDb()).toEqual({ products: 2, customers: 1 });
    expect(await db.products.get('a')).toMatchObject({ workspace_id: DEFAULT_WORKSPACE_ID, stock_quantity: 7, sale_price: 1.5 });
    expect(await db.products.get('a')).not.toHaveProperty('_rev');
    expect(await db.customers.get('c')).toMatchObject({ points: 9, credit_balance: 5, tier: 'bronze' });

    await db.products.clear(); // the owner removed everything on purpose
    expect(await LegacyImportService.importFromRxDb()).toEqual({ products: 0, customers: 0 });
    expect(await db.products.count()).toBe(0);

    const old = await new Dexie(name).open();
    expect(await old.table('docs').count()).toBe(3);
    old.close();
  });

  it('turns an old price in cents into a sale price', async () => {
    await writeOld('products', 1, [
      oldProduct('cents', { sale_price: undefined, priceCents: 250 }),
      oldProduct('bare', { sale_price: undefined }),
    ]);

    expect(await LegacyImportService.importFromRxDb()).toEqual({ products: 2, customers: 0 });
    expect((await db.products.get('cents'))?.sale_price).toBe(2.5);
    expect((await db.products.get('bare'))?.sale_price).toBe(0);
  });

  it('does not touch a table that already has rows', async () => {
    await writeOld('products', 1, [oldProduct('a')]);
    await DemoDataService.seed('ws');
    expect(await LegacyImportService.importFromRxDb()).toEqual({ products: 0, customers: 0 });
    expect(await db.products.count()).toBe(22);
  });

  it('reads the older schema version when the newer one is empty', async () => {
    await writeOld('products', 0, [oldProduct('v0')]);
    await writeOld('products', 1, []);
    expect((await LegacyImportService.importFromRxDb()).products).toBe(1);
  });

  it('does nothing and creates nothing on a new device', async () => {
    expect(await LegacyImportService.importFromRxDb()).toEqual({ products: 0, customers: 0 });
    expect(await Dexie.getDatabaseNames()).toEqual(['PulseDB']);
  });

  it('imports once when two windows start together', async () => {
    await writeOld('products', 1, [oldProduct('a')]);
    const results = await Promise.all([LegacyImportService.importFromRxDb(), LegacyImportService.importFromRxDb()]);
    expect(results.map(r => r.products).sort()).toEqual([0, 1]);
  });
});

describe('upgrade to one workspace id', () => {
  it('moves placeholder rows and keeps a real workspace', async () => {
    await db.delete();
    const v23 = new Dexie('PulseDB');
    v23.version(23).stores({ products: 'id, workspace_id', suppliers: 'id, workspace_id', workspaces: 'id' });
    await v23.table('products').bulkAdd([{ id: 'a', workspace_id: PLACEHOLDER_WORKSPACE_ID }, { id: 'b', workspace_id: 'real' }]);
    await v23.table('suppliers').add({ id: 's', workspace_id: PLACEHOLDER_WORKSPACE_ID });
    v23.close();

    const upgraded = new PulseDatabase();
    expect((await upgraded.products.toArray()).map(p => p.workspace_id)).toEqual([DEFAULT_WORKSPACE_ID, 'real']);
    expect((await upgraded.suppliers.get('s'))?.workspace_id).toBe(DEFAULT_WORKSPACE_ID);
    upgraded.close();
  });

  it('moves placeholder cash transactions too', async () => {
    await db.delete();
    const v23 = new Dexie('PulseDB');
    v23.version(23).stores({ cash_transactions: 'id, shift_id, type, created_at, *_synced' });
    await v23.table('cash_transactions').add({
      id: 't1', shift_id: '', type: 'sale', amount: 5, created_at: '2026-01-01T00:00:00.000Z',
      workspace_id: PLACEHOLDER_WORKSPACE_ID,
    });
    v23.close();

    const upgraded = new PulseDatabase();
    expect((await upgraded.cash_transactions.get('t1'))?.workspace_id).toBe(DEFAULT_WORKSPACE_ID);
    upgraded.close();
  });
});

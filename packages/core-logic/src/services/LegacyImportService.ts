import { db, LocalCustomer, LocalProduct } from '../database/dexieDb';
import { DEFAULT_WORKSPACE_ID, PLACEHOLDER_WORKSPACE_ID } from '../database/workspace';

/**
 * Until this version the POS and inventory screens kept products and customers in a
 * separate RxDB database. RxDB stores each collection in its own IndexedDB database,
 * named rxdb-dexie-<db>--<schema version>--<collection>, with the rows in "docs".
 * They are read directly and read-only, so the old data stays exactly as it was.
 */
const OLD_DB_NAME = /^rxdb-dexie-pulse_pos_db--(\d+)--(products|customers)$/;
const DONE_KEY = 'rxdb_import_done';

type Row = Record<string, any>;

export const LegacyImportService = {
  /**
   * Copies old products and customers into the main database, once per device and
   * only into empty tables. Old cashiers are left out: they were all sample accounts
   * with public PINs.
   */
  async importFromRxDb(): Promise<{ products: number; customers: number }> {
    const none = { products: 0, customers: 0 };
    if (await db.sync_metadata.get({ key: DONE_KEY })) return none;

    const [oldProducts, oldCustomers] = await Promise.all([readOld('products'), readOld('customers')]);

    return db.transaction('rw', db.products, db.customers, db.sync_metadata, async () => {
      // Checked again here, a second window may have finished in the meantime
      if (await db.sync_metadata.get({ key: DONE_KEY })) return none;

      const products = (await db.products.count()) === 0 ? oldProducts.map(toProduct) : [];
      const customers = (await db.customers.count()) === 0 ? oldCustomers.map(toCustomer) : [];
      await db.products.bulkAdd(products);
      await db.customers.bulkAdd(customers);
      await db.sync_metadata.add({ key: DONE_KEY, value: 'true', updated_at: new Date() });
      return { products: products.length, customers: customers.length };
    });
  },
};

async function readOld(collection: 'products' | 'customers'): Promise<Row[]> {
  const versions = (await indexedDB.databases())
    .map(({ name }) => OLD_DB_NAME.exec(name ?? ''))
    .filter((match): match is RegExpExecArray => match?.[2] === collection)
    .sort((a, b) => Number(b[1]) - Number(a[1]));

  // Newest schema first; an update that never finished can leave it empty
  for (const [name] of versions) {
    const rows = (await readDocs(name)).filter(row => row.id && !isDeleted(row));
    if (rows.length > 0) return rows;
  }
  return [];
}

/** RxDB writes indexed booleans as '1' and '0'. */
const isDeleted = (row: Row) => row._deleted === true || row._deleted === '1';

function readDocs(name: string): Promise<Row[]> {
  return new Promise((resolve, reject) => {
    const open = indexedDB.open(name);
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
      const old = open.result;
      if (!old.objectStoreNames.contains('docs')) {
        old.close();
        return resolve([]);
      }
      const request = old.transaction('docs', 'readonly').objectStore('docs').getAll();
      request.onsuccess = () => { old.close(); resolve(request.result); };
      request.onerror = () => { old.close(); reject(request.error); };
    };
  });
}

function common({ _deleted, _meta, _rev, _attachments, ...fields }: Row): any {
  const known = fields.workspace_id && ![PLACEHOLDER_WORKSPACE_ID, 'default'].includes(fields.workspace_id);
  return {
    ...fields,
    workspace_id: known ? fields.workspace_id : DEFAULT_WORKSPACE_ID,
    updated_at: fields.updated_at ?? new Date().toISOString(),
    _synced: false,
    _dirty: true,
  };
}

function toProduct({ priceCents, ...row }: Row): LocalProduct {
  const fields = common(row);
  return {
    is_quick_key: false,
    age_restricted: false,
    ...fields,
    // An old row that never had a sale price keeps the one computed from its cents
    sale_price: fields.sale_price ?? (priceCents ?? 0) / 100,
    // Old rows can hold null where a number is expected
    cost_price: Number(fields.cost_price) || 0,
    stock_quantity: Number(fields.stock_quantity) || 0,
    min_stock_level: Number(fields.min_stock_level ?? 5),
  };
}

function toCustomer({ loyalty_points, ...row }: Row): LocalCustomer {
  const fields = common(row);
  return {
    tier: 'bronze',
    total_spent: 0,
    visit_count: 0,
    tags: [],
    credit_balance: 0,
    ...fields,
    // Newer old rows carry both names, one of them still at zero
    points: Number(fields.points || loyalty_points) || 0,
  };
}

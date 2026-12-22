import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

import { db, type LocalProduct, type LocalProductBarcode, type LocalProductVariant } from '../../database/dexieDb';
import { buildLabelRows, getLabelRows } from '../labels';

const cola: LocalProduct = {
  id: 'cola', workspace_id: 'ws', name: 'Cola', barcode: '111', sku: 'C-1',
  cost_price: 0.8, sale_price: 1.5, stock_quantity: 12, min_stock_level: 5, is_quick_key: false, age_restricted: false,
};
const shirt: LocalProduct = {
  id: 'shirt', workspace_id: 'ws', name: 'Shirt', barcode: 'parent-code', sku: 'PARENT',
  cost_price: 4, sale_price: 10, stock_quantity: 99, min_stock_level: 2, is_quick_key: false, age_restricted: false,
};
const gone: LocalProduct = { ...cola, id: 'gone', name: 'Gone', _deleted: true };
const elsewhere: LocalProduct = { ...cola, id: 'elsewhere', workspace_id: 'other', name: 'Elsewhere' };

const small: LocalProductVariant = {
  id: 'v-s', workspace_id: 'ws', product_id: 'shirt', name: 'S', barcode: '111-s', sku: 'SH-S', attributes: { size: 'S' },
  cost_price: 1, sale_price: 2.5, stock_quantity: 4, min_stock_level: 1, is_active: true,
};
const medium: LocalProductVariant = {
  id: 'v-m', workspace_id: 'ws', product_id: 'shirt', name: 'M', barcode: '222-m', sku: 'SH-M', attributes: { size: 'M' },
  cost_price: 1, sale_price: 3, stock_quantity: 0, min_stock_level: 1, is_active: true,
};
const switchedOff: LocalProductVariant = { ...medium, id: 'v-l', name: 'L', barcode: '333-l', sku: 'SH-L', sale_price: 4, stock_quantity: 5, is_active: false };
const removed: LocalProductVariant = { ...medium, id: 'v-xl', name: 'XL', barcode: '444-xl', sku: 'SH-XL', sale_price: 5, stock_quantity: 6, _deleted: true };
const elsewhereVariant: LocalProductVariant = { ...small, id: 'v-other', workspace_id: 'other', barcode: '999' };

const caseBarcode: LocalProductBarcode = { id: 'b-1', product_id: 'shirt', barcode: 'CASE-6', multiplier: 6 };
const oldBarcode: LocalProductBarcode = { id: 'b-2', product_id: 'shirt', barcode: 'OLD-1', multiplier: 1, _deleted: true };

beforeEach(async () => {
  await Promise.all([db.products.clear(), db.product_variants.clear(), db.product_barcodes.clear()]);
});

describe('buildLabelRows', () => {
  it('keeps a product without variants as one row with its own data and extra barcodes', () => {
    const rows = buildLabelRows(
      [
        { id: 'cola', name: 'Cola', barcode: '111', sku: 'C-1', sale_price: 1.499, stock_quantity: 12 },
        { id: 'gone', name: 'Gone', sale_price: 1, stock_quantity: 1, _deleted: true },
      ],
      [],
      [
        { product_id: 'cola', barcode: '999' },
        { product_id: 'cola', barcode: 'OLD-1', _deleted: true },
        { product_id: 'cola', barcode: '' },
      ],
    );

    expect(rows).toEqual([
      { id: 'cola', product_id: 'cola', name: 'Cola', barcode: '111', sku: 'C-1', sale_price: 1.5, stock_quantity: 12, extra_barcodes: ['999'] },
    ]);
  });

  it('prints one row per active variant, each with its own price, stock and codes', () => {
    const rows = buildLabelRows(
      [{ id: 'shirt', name: 'Shirt', barcode: 'parent-code', sku: 'PARENT', sale_price: 10, stock_quantity: 99 }],
      [
        { id: 'v-s', product_id: 'shirt', name: 'S', barcode: '111-s', sku: 'SH-S', sale_price: 2.5, stock_quantity: 4, is_active: true },
        { id: 'v-m', product_id: 'shirt', name: 'M', barcode: '222-m', sku: 'SH-M', sale_price: 3, stock_quantity: 0, is_active: true },
        { id: 'v-l', product_id: 'shirt', name: 'L', barcode: '333-l', sku: 'SH-L', sale_price: 4, stock_quantity: 5, is_active: false },
        { id: 'v-xl', product_id: 'shirt', name: 'XL', barcode: '444-xl', sku: 'SH-XL', sale_price: 5, stock_quantity: 6, is_active: true, _deleted: true },
      ],
      [],
    );

    expect(rows).toEqual([
      { id: 'v-m', product_id: 'shirt', variant_id: 'v-m', name: 'Shirt (M)', barcode: '222-m', sku: 'SH-M', sale_price: 3, stock_quantity: 0, extra_barcodes: [] },
      { id: 'v-s', product_id: 'shirt', variant_id: 'v-s', name: 'Shirt (S)', barcode: '111-s', sku: 'SH-S', sale_price: 2.5, stock_quantity: 4, extra_barcodes: [] },
    ]);
    expect(rows.map((r) => r.name)).not.toContain('Shirt');
    expect(rows.map((r) => r.sale_price)).not.toContain(10);
    expect(rows.map((r) => r.stock_quantity)).not.toContain(99);
  });

  it('falls back to the parent row when no variant is left to print', () => {
    const rows = buildLabelRows(
      [{ id: 'shirt', name: 'Shirt', barcode: 'parent-code', sku: 'PARENT', sale_price: 10, stock_quantity: 99 }],
      [
        { id: 'v-l', product_id: 'shirt', name: 'L', barcode: '333-l', sku: 'SH-L', sale_price: 4, stock_quantity: 5, is_active: false },
        { id: 'v-xl', product_id: 'shirt', name: 'XL', barcode: '444-xl', sku: 'SH-XL', sale_price: 5, stock_quantity: 6, is_active: true, _deleted: true },
      ],
      [{ product_id: 'shirt', barcode: 'CASE-6' }],
    );

    expect(rows).toEqual([
      { id: 'shirt', product_id: 'shirt', name: 'Shirt', barcode: 'parent-code', sku: 'PARENT', sale_price: 10, stock_quantity: 99, extra_barcodes: ['CASE-6'] },
    ]);
  });
});

describe('getLabelRows', () => {
  it('reads one workspace and keeps variant rows and extra barcodes', async () => {
    await db.products.bulkAdd([shirt, cola, gone, elsewhere]);
    await db.product_variants.bulkAdd([small, medium, switchedOff, removed, elsewhereVariant]);
    await db.product_barcodes.bulkAdd([caseBarcode, oldBarcode]);

    const rows = await getLabelRows('ws');

    expect(rows).toEqual([
      { id: 'cola', product_id: 'cola', name: 'Cola', barcode: '111', sku: 'C-1', sale_price: 1.5, stock_quantity: 12, extra_barcodes: [] },
      { id: 'v-m', product_id: 'shirt', variant_id: 'v-m', name: 'Shirt (M)', barcode: '222-m', sku: 'SH-M', sale_price: 3, stock_quantity: 0, extra_barcodes: ['CASE-6'] },
      { id: 'v-s', product_id: 'shirt', variant_id: 'v-s', name: 'Shirt (S)', barcode: '111-s', sku: 'SH-S', sale_price: 2.5, stock_quantity: 4, extra_barcodes: ['CASE-6'] },
    ]);
  });

  it('has nothing to print for a workspace without products', async () => {
    await db.products.bulkAdd([shirt, elsewhere]);
    expect(await getLabelRows('empty')).toEqual([]);
  });
});

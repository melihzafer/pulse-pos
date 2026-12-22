import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

import { db, LocalProduct } from '../../database/dexieDb';
import { StockService } from '../StockService';
import { CodeTakenError, VariantService } from '../VariantService';

const shirt: LocalProduct = {
  id: 'shirt', workspace_id: 'ws', name: 'Shirt', barcode: '111', cost_price: 4, sale_price: 10,
  stock_quantity: 3, min_stock_level: 2, is_quick_key: false, age_restricted: false,
};
const sizes = [{ name: 'Size', values: ['S', 'M'] }];

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.products.add(shirt);
});

describe('variants', () => {
  it('creates only the missing combinations and never a duplicate', async () => {
    expect(await VariantService.saveAttributes(shirt, [{ name: 'Size', values: ['S', 'M', ' m '] }])).toHaveLength(2);
    expect(await VariantService.saveAttributes(shirt, [{ name: 'size', values: ['s', 'M', 'L'] }])).toMatchObject([{ name: 'L', min_stock_level: 2 }]);
    expect(await db.product_variants.count()).toBe(3);
  });

  it('does not recreate a switched-off variant', async () => {
    const [small] = await VariantService.saveAttributes(shirt, sizes);
    await VariantService.saveVariants('shirt', [{ id: small.id, is_active: false }]);
    expect(await VariantService.saveAttributes(shirt, sizes)).toHaveLength(0);
  });

  it('saves a change set with stock movements, or nothing when a barcode is taken', async () => {
    const [small, medium] = await VariantService.saveAttributes(shirt, sizes);
    await VariantService.saveVariants('shirt', [{ id: small.id, barcode: '222', stock_quantity: 7, sale_price: 12 }], { userId: 'ann' });
    expect(await db.stock_movements.toArray()).toMatchObject([{ variant_id: small.id, quantity_change: 7, user_id: 'ann' }]);

    await expect(VariantService.saveVariants('shirt', [{ id: medium.id, barcode: '111', stock_quantity: 5 }])).rejects.toBeInstanceOf(CodeTakenError);
    expect((await db.product_variants.get(medium.id))?.stock_quantity).toBe(0);
    expect(await db.stock_movements.count()).toBe(1);
  });

  it('refuses to change variants of another product', async () => {
    await db.products.add({ ...shirt, id: 'hat', name: 'Hat', barcode: '222' });
    await db.product_variants.add({
      id: 'vB', workspace_id: 'ws', product_id: 'hat', name: 'One size', attributes: {},
      cost_price: 2, sale_price: 5, stock_quantity: 0, min_stock_level: 1, is_active: true,
    } as never);

    await expect(VariantService.saveVariants('shirt', [{ id: 'vB', sale_price: 99 }])).rejects.toThrow('VARIANT_NOT_FOUND');
    expect((await db.product_variants.get('vB'))?.sale_price).toBe(5);

    await expect(VariantService.saveAttributes(shirt, [{ name: 'Size', values: ['S'] }], { switchOff: ['vB'] })).rejects.toThrow('VARIANT_NOT_FOUND');
    expect((await db.product_variants.get('vB'))?.is_active).toBe(true);
    expect(await db.variant_attributes.where('product_id').equals('shirt').count()).toBe(0);
  });
});

describe('stock', () => {
  it('sets a counted level and records the difference', async () => {
    expect(await StockService.adjustStock({ productId: 'shirt', setTo: 10, reason: 'counting_error' })).toBe(10);
    expect(await StockService.getHistory('shirt')).toMatchObject([{ quantity_change: 7, reason: 'correction' }]);
  });

  it('lets stock that sales took below zero be topped up', async () => {
    await db.products.update('shirt', { stock_quantity: -5 });
    expect(await StockService.adjustStock({ productId: 'shirt', quantityChange: 2, movement: 'restock' })).toBe(-3);
  });
});

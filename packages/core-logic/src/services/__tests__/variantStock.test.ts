import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';

import { db, LocalProduct } from '../../database/dexieDb';
import { VariantService } from '../VariantService';

const cola: LocalProduct = {
  id: 'cola', workspace_id: 'ws', name: 'Cola', barcode: '111', cost_price: 0.8, sale_price: 1.5,
  stock_quantity: 100, min_stock_level: 20, is_quick_key: false, age_restricted: false,
};
const sizes = [{ name: 'Size', values: ['S', 'M'] }];

const product = () => db.products.get('cola');
const stock = async () => Object.fromEntries((await db.product_variants.toArray()).map((v) => [v.name, v.stock_quantity]));

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
  await db.products.add(cola);
});

describe('stock of a product that gets variants', () => {
  it('moves the chosen quantities and keeps the rest countable', async () => {
    await VariantService.saveAttributes(cola, sizes, { shares: [{ variant: 'S', quantity: 60 }, { variant: 'M', quantity: 30 }] });
    expect(await stock()).toEqual({ S: 60, M: 30 });
    expect((await product())?.stock_quantity).toBe(10);
    expect((await db.stock_movements.toArray()).reduce((sum, m) => sum + m.quantity_change, 0)).toBe(0);
  });

  it('creates nothing when more is handed out than there is', async () => {
    await expect(VariantService.saveAttributes(cola, sizes, { shares: [{ variant: 'S', quantity: 101 }] })).rejects.toThrow('NOT_ENOUGH_STOCK');
    expect(await db.product_variants.count()).toBe(0);
    expect((await product())?.stock_quantity).toBe(100);
  });

  it('carries the stock of replaced variants to the new ones', async () => {
    await VariantService.saveAttributes(cola, sizes, { shares: [{ variant: 'S', quantity: 100 }] });
    const next = [...sizes, { name: 'Colour', values: ['Red'] }];
    const stale = VariantService.staleVariants(next, await db.product_variants.toArray());
    expect(stale.map((v) => v.name).sort()).toEqual(['M', 'S']);

    await VariantService.saveAttributes(cola, next, { switchOff: stale.map((v) => v.id), shares: [{ variant: 'S / Red', quantity: 100 }] });
    expect(await stock()).toEqual({ S: 0, M: 0, 'S / Red': 100, 'M / Red': 0 });

    // Going back to sizes only brings S and M back instead of leaving the product unsellable
    const coloured = VariantService.staleVariants(sizes, await db.product_variants.toArray());
    await VariantService.saveAttributes(cola, sizes, { switchOff: coloured.map((v) => v.id) });
    expect((await db.product_variants.filter((v) => v.is_active).toArray()).map((v) => v.name).sort()).toEqual(['M', 'S']);
  });

  it('gives the stock back when every variant is switched off', async () => {
    await VariantService.saveAttributes(cola, sizes, { shares: [{ variant: 'S', quantity: 40 }] });
    await VariantService.saveVariants('cola', (await db.product_variants.toArray()).map((v) => ({ id: v.id, is_active: false })));
    expect((await product())?.stock_quantity).toBe(100);
  });

  it('saves variant cost and minimum, and the product follows a price all variants share', async () => {
    await VariantService.saveAttributes(cola, sizes);
    const changes = (await db.product_variants.toArray()).map((v) => ({ id: v.id, sale_price: 2, cost_price: 1, min_stock_level: 3 }));
    await VariantService.saveVariants('cola', changes);
    expect(await db.product_variants.toArray()).toMatchObject([{ cost_price: 1, min_stock_level: 3 }, { cost_price: 1, min_stock_level: 3 }]);
    expect(await product()).toMatchObject({ sale_price: 2, cost_price: 1 });
  });
});

import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { db } from '../../database/dexieDb';
import { AuthService } from '../AuthService';
import { MarketService } from '../MarketService';
import { ReturnService } from '../ReturnService';
import { SalesService } from '../SalesService';

const product = {
  id: 'p', workspace_id: 'w', name: 'Coffee', sku: '12345', cost_price: 1, sale_price: 30, stock_quantity: 10,
  min_stock_level: 0, is_quick_key: false, age_restricted: false,
};

beforeEach(async () => {
  await db.delete();
  await db.open();
});

it('does not let a role editor give themselves more than they hold', async () => {
  await db.roles.add({ id: 'r', workspace_id: 'w', name: 'Editor', permissions: ['settings.roles'], is_system: false } as never);
  await db.users.add({ id: 'u', workspace_id: 'w', username: 'alice', role_id: 'r', is_active: true } as never);

  await expect(AuthService.updateRole('r', { permissions: ['settings.roles', 'pos.refund'] }, 'u')).rejects.toThrow();
  await expect(AuthService.createRole({ workspaceId: 'w', name: 'Big', permissions: ['pos.refund'] }, undefined, undefined, 'u')).rejects.toThrow();
  expect((await db.roles.get('r'))?.permissions).toEqual(['settings.roles']);
});

it('takes the gift off the shelf when the donation is refunded', async () => {
  await db.products.add(product);
  const { sale } = await SalesService.completeSale({
    workspaceId: 'w', userId: 'u',
    items: [{ id: 'l', product, quantity: 1, subtotal: 30, isPayItForward: true }],
    payments: [{ method: 'cash', amount: 30 }],
  });

  await ReturnService.refundSale({
    saleId: sale.id, lines: [{ saleItemId: sale.items[0].id, quantity: 1, restock: true }],
    method: 'cash', reason: 'changed_mind', userId: 'u',
  });

  expect((await db.pay_it_forward.toArray()).map((gift) => gift.status)).toEqual(['cancelled']);
});

it('charges exactly the price printed on a scale label', async () => {
  await db.products.add(product);
  const found = await new MarketService().findProduct('2712345010000');
  expect(Math.round((found?.priceOverride ?? product.sale_price) * (found?.quantity ?? 0) * 100) / 100).toBe(10);
});

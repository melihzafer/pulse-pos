import type { TFunction } from 'i18next';
import { db, type LocalSale, type WorkspaceSettings } from '@pulse/core-logic';
import type { ReceiptSale, ReceiptShop } from './receiptHtml';

const text = (value: string | undefined) => value?.trim() || undefined;

export const shopOf = (settings: Partial<WorkspaceSettings>): ReceiptShop => ({
  name: text(settings.business_name),
  address: text(settings.address),
  phone: text(settings.phone),
  vatNumber: text(settings.vat_number),
  header: text(settings.receipt_header),
  footer: text(settings.receipt_footer),
});

export async function loadShop(workspaceId: string): Promise<ReceiptShop> {
  return shopOf((await db.workspace_settings.where('workspace_id').equals(workspaceId).first()) ?? {});
}

/** Everything a receipt shows about one stored sale */
export async function saleDetails(sale: LocalSale): Promise<ReceiptSale> {
  const items = sale.items?.length ? sale.items : await db.sale_items.where('sale_id').equals(sale.id).toArray();
  const user = sale.user_id ? (await db.users.get(sale.user_id)) ?? (await db.cashiers.get(sale.user_id)) : undefined;
  const customer = sale.customer_id ? await db.customers.get(sale.customer_id) : undefined;
  const promotionIds = [...new Set(items.flatMap((i) => (i.promotion_id ? [i.promotion_id] : [])))];
  const promotions = await db.promotions.bulkGet(promotionIds);
  return {
    sale,
    items,
    cashierName: user ? user.full_name || user.username : undefined,
    customer,
    promotionNames: promotions.flatMap((p) => (p ? [p.name] : [])),
  };
}

export async function lastSale(workspaceId: string): Promise<ReceiptSale | null> {
  const sale = await db.sales.orderBy('created_at').reverse().filter((s) => s.workspace_id === workspaceId && s.status === 'completed').first();
  return sale ? saleDetails(sale) : null;
}

/** A made-up sale that shows every part of a design. Only for the preview and a test print. */
export function exampleSale(t: TFunction, workspaceId: string): ReceiptSale {
  const item = (n: number, price: number, quantity: number, discount?: number) => ({
    id: String(n), sale_id: 'example', product_id: String(n), product_name_snapshot: t('example.item', { number: n }),
    cost_snapshot: 0, price_snapshot: price, quantity, discount,
  });
  return {
    sale: {
      id: 'example', workspace_id: workspaceId, total_amount: 13.2, payment_method: 'split', status: 'completed',
      payments: [{ method: 'cash', amount: 8.2 }, { method: 'card', amount: 5 }],
      created_at: new Date().toISOString(), receipt_number: '000000', tax_amount: 2.2, tax_rate: 20, cash_tendered: 10, change_given: 1.8,
    },
    items: [item(1, 2.5, 2), item(2, 6.9, 1, 1), item(3, 1.15, 2)],
    cashierName: t('example.cashier'),
    customer: { id: 'example', workspace_id: workspaceId, name: t('example.customer'), points: 120, tier: 'silver', total_spent: 0, visit_count: 0, tags: [], credit_balance: 0 },
    promotionNames: [t('example.promotion')],
  };
}

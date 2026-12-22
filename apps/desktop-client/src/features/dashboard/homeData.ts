import { daysToExpiry, db, DrawerService, roundMoney, type LocalSale, type LocalShift, type PeriodSummary } from '@pulse/core-logic';
import type { HourTotal } from './SalesByHour';

const DAY = 86_400_000;

export interface Attention {
  lowStock: number;
  expiring: number;
  oldLayaways: string[];
  duePurchaseOrders: string[];
}

export interface HomeData {
  today: PeriodSummary;
  /** Sales of yesterday up to the same time of day */
  yesterday: number;
  hours: HourTotal[];
  recent: LocalSale[];
  shift: LocalShift | null;
  cashInDrawer: number | null;
  attention: Attention;
}

export async function loadHome(workspaceId: string): Promise<HomeData> {
  const now = new Date();
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const yesterdayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const yesterdayNow = new Date(yesterdayStart);
  yesterdayNow.setHours(now.getHours(), now.getMinutes(), now.getSeconds());
  const endOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).getTime() - 1;
  const mine = (row: { workspace_id?: string; _deleted?: boolean }) => row.workspace_id === workspaceId && !row._deleted;

  const today = await DrawerService.summarize({ workspaceId, from: midnight.toISOString() });
  const yesterday = await DrawerService.summarize({ workspaceId, from: yesterdayStart.toISOString(), to: yesterdayNow.toISOString() });

  const todaySales = await db.sales.where('created_at').aboveOrEqual(midnight.toISOString())
    .filter((s) => mine(s) && s.status !== 'void').toArray();
  const byHour = new Map<number, number>();
  for (const sale of todaySales) {
    const hour = new Date(sale.created_at ?? now).getHours();
    const giftCards = (sale.items ?? []).filter((i) => i.gift_card_number).reduce((sum, i) => sum + i.price_snapshot * i.quantity, 0);
    byHour.set(hour, roundMoney((byHour.get(hour) ?? 0) + sale.total_amount - giftCards));
  }
  const hours: HourTotal[] = [];
  if (byHour.size) {
    const last = Math.max(now.getHours(), ...byHour.keys());
    for (let hour = Math.min(...byHour.keys()); hour <= last; hour++) hours.push({ hour, total: byHour.get(hour) ?? 0 });
  }

  const recent = await db.sales.orderBy('created_at').reverse().filter(mine).limit(8).toArray();
  const shift = (await DrawerService.getOpenShift(workspaceId)) ?? null;
  const cashInDrawer = shift ? (await DrawerService.summarizeShift(shift)).cash.expected : null;

  // Must count what the inventory screen lists under "low": that screen's rule is in
  // inventory/products/catalog.ts, where stock of a product with variants is judged per variant
  const products = await db.products.filter((p) => !p._deleted).toArray();
  const variants = await db.product_variants.filter((v) => !v._deleted && v.is_active).toArray();
  const variantLow = new Map<string, boolean>();
  for (const v of variants) variantLow.set(v.product_id, variantLow.get(v.product_id) || v.stock_quantity <= v.min_stock_level);
  const lowStock = products.filter((p) => variantLow.get(p.id) ?? (p.stock_quantity ?? 0) <= (p.min_stock_level ?? 0)).length;
  const productIds = new Set(products.map((p) => p.id));
  const expiring = await db.product_batches
    .filter((b) => mine(b) && productIds.has(b.product_id) && !b.is_depleted && b.quantity > 0
      && Boolean(b.expiry_date) && daysToExpiry(b.expiry_date as string) <= 7).count();
  const monthAgo = new Date(now.getTime() - 30 * DAY).toISOString();
  const oldLayaways = await db.layaway_orders
    .filter((o) => mine(o) && o.status === 'active' && o.balance_due > 0 && o.created_at < monthAgo).toArray();
  const due = await db.purchase_orders
    .filter((o) => mine(o) && !['draft', 'received', 'cancelled'].includes(o.status)
      && Boolean(o.expected_delivery_date) && new Date(o.expected_delivery_date as string).getTime() <= endOfToday).toArray();

  return {
    today,
    yesterday: yesterday.sales,
    hours,
    recent,
    shift,
    cashInDrawer,
    attention: { lowStock, expiring, oldLayaways: oldLayaways.map((o) => o.id), duePurchaseOrders: due.map((o) => o.id) },
  };
}

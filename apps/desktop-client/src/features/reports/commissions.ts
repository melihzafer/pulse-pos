import { db, roundMoney, sumMoney, type CommissionEarned } from '@pulse/core-logic';
import type { Range } from './period';

export interface EarnedLine extends CommissionEarned {
  /** What is really owed or was paid: refunded units earn nothing */
  due: number;
}

const inRange = (createdAt: string | undefined, { from, to }: Range) =>
  (createdAt ?? '') >= from.toISOString() && (createdAt ?? '') <= to.toISOString();

/** Commission of a period. Open lines shrink when the goods were given back. */
export async function earnedLines(workspaceId: string, range: Range): Promise<EarnedLine[]> {
  const found = await db.commission_earned.where('workspace_id').equals(workspaceId)
    .filter((e) => e.status !== 'cancelled' && inRange(e.created_at, range)).toArray();
  const ofSales = await db.sales.bulkGet(found.map((e) => e.sale_id));
  const rows = found.filter((e, i) => e.status === 'paid' || ofSales[i]?.status !== 'void');
  const itemIds = rows.flatMap((e) => (e.status !== 'paid' && e.sale_item_id ? [e.sale_item_id] : []));
  const items = await db.sale_items.bulkGet(itemIds);
  const sold = new Map(items.flatMap((i) => (i ? [[i.id, i.quantity] as const] : [])));
  const sales = [...new Set(rows.map((e) => e.sale_id))];
  const returns = sales.length
    ? await db.returns.where('original_sale_id').anyOf(sales).filter((r) => !r._deleted && r.status === 'completed').toArray()
    : [];
  const returned = returns.length ? await db.return_items.where('return_id').anyOf(returns.map((r) => r.id)).toArray() : [];
  const back = new Map<string, number>();
  for (const r of returned) back.set(r.original_sale_item_id, (back.get(r.original_sale_item_id) ?? 0) + r.quantity_returned);

  return rows.map((e) => {
    const quantity = e.sale_item_id ? sold.get(e.sale_item_id) : undefined;
    if (e.status === 'paid' || !quantity) return { ...e, due: e.amount };
    const kept = Math.max(0, quantity - (back.get(e.sale_item_id ?? '') ?? 0));
    return { ...e, due: roundMoney((e.amount * kept) / quantity) };
  });
}

/**
 * Pays one seller's open commission of the period: marks the lines and writes the payout in
 * one transaction. Returns the amount. Throws NOTHING_OPEN when somebody else paid it first.
 */
export async function payCommission(workspaceId: string, userId: string, range: Range): Promise<number> {
  const tables = [db.sales, db.commission_earned, db.commission_payouts, db.sale_items, db.returns, db.return_items];
  return db.transaction('rw', tables, async () => {
    const open = (await earnedLines(workspaceId, range)).filter((e) => e.user_id === userId && e.status !== 'paid');
    const amount = sumMoney(open.map((e) => e.due));
    if (amount <= 0) throw new Error('NOTHING_OPEN');
    for (const e of open) {
      await db.commission_earned.update(e.id, e.due > 0
        ? { status: 'paid', amount: e.due, _synced: false, _dirty: true }
        : { status: 'cancelled', _synced: false, _dirty: true });
    }
    const now = new Date().toISOString();
    await db.commission_payouts.add({
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      user_id: userId,
      amount,
      period_start: range.from.toISOString(),
      period_end: range.to.toISOString(),
      status: 'paid',
      paid_at: now,
      created_at: now,
      _synced: false,
      _dirty: true,
    });
    return amount;
  });
}

/** One percentage for all of a person's sales. Replaces older detailed rules so it really applies. */
export async function setCommissionRate(userId: string, rate: number): Promise<void> {
  if (!(rate >= 0 && rate <= 100)) throw new Error('INVALID_RATE');
  await db.transaction('rw', db.users, db.commission_rates, async () => {
    const now = new Date().toISOString();
    await db.users.update(userId, { commission_rate: rate, updated_at: now, _synced: false, _dirty: true });
    await db.commission_rates.where('user_id').equals(userId).modify((r) => {
      r.is_active = false;
      r.updated_at = now;
      r._dirty = true;
    });
  });
}

import { db } from '../database/dexieDb';
import type { Customer, Sale } from '../types';
import { roundMoney, sumMoney } from '../utils/money';

/** One point for every 10 EUR of a sale. Points decide the tier and nothing else. */
export const LOYALTY = {
  spendPerPoint: 10,
  tiers: [
    { tier: 'platinum', points: 2500 },
    { tier: 'gold', points: 1000 },
    { tier: 'silver', points: 500 },
    { tier: 'bronze', points: 0 },
  ],
} as const;

const tierFor = (points: number): Customer['tier'] => LOYALTY.tiers.find(t => points >= t.points)?.tier ?? 'bronze';
const pointsFor = (amount: number) => Math.floor(roundMoney(amount) / LOYALTY.spendPerPoint);

export class LoyaltyService {
  static async processSale(sale: Sale): Promise<{ pointsEarned: number; newTier: string; previousTier: string } | null> {
    if (!sale.customer_id) return null;
    // Buying a gift card is not spending yet
    const giftCards = sumMoney((sale.items ?? []).filter(i => i.gift_card_number).map(i => i.price_snapshot * i.quantity));
    return this.apply(sale.customer_id, sale.total_amount - giftCards, 1);
  }

  /**
   * Takes back what a refunded amount had earned. `saleLeft` is what of that sale still counted
   * before this refund: points are what the sale loses as a whole, so that refunding it in
   * small parts takes back as much as refunding it at once.
   */
  static async reverse(customerId: string, amount: number, saleLeft = amount): Promise<void> {
    await this.apply(customerId, -amount, 0, pointsFor(Math.max(0, saleLeft - amount)) - pointsFor(saleLeft));
  }

  private static async apply(customerId: string, amount: number, visits: number, pointsChange = pointsFor(amount)) {
    return db.transaction('rw', db.customers, async () => {
      const customer = await db.customers.get(customerId);
      if (!customer) return null;
      const spent = Math.max(0, roundMoney((customer.total_spent || 0) + amount));
      const pointsEarned = pointsChange;
      const points = Math.max(0, (customer.points || 0) + pointsEarned);
      const newTier = tierFor(points);
      const now = new Date().toISOString();
      await db.customers.update(customer.id, {
        points,
        total_spent: spent,
        visit_count: (customer.visit_count || 0) + visits,
        ...(visits > 0 && { last_visit_date: now }),
        tier: newTier,
        updated_at: now,
        _synced: false,
        _dirty: true,
      });
      return { pointsEarned, newTier, previousTier: customer.tier };
    });
  }

  static async getCustomerTier(customerId: string) {
    const customer = await db.customers.get(customerId);
    return customer?.tier || 'bronze';
  }
}

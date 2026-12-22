import { db, LocalCommissionRate, LocalCommissionEarned, LocalCommissionPayout } from '../database/dexieDb';
import type { CommissionRate, CommissionEarned, CommissionPayout, Sale } from '../types';
import { roundMoney, sumMoney } from '../utils/money';

/** A date without a time is that whole local day */
const dayStart = (value: string) => (value.length === 10 ? new Date(`${value}T00:00:00`).toISOString() : value);
const dayEnd = (value: string) => (value.length === 10 ? new Date(`${value}T23:59:59.999`).toISOString() : value);

export const CommissionService = {
  async setRate(data: {
    workspaceId: string;
    userId: string;
    type: 'percentage' | 'fixed' | 'per_unit';
    rate: number;
    productId?: string;
    categoryId?: string;
  }): Promise<CommissionRate> {
    if (data.rate < 0) throw new Error('RATE_CANNOT_BE_NEGATIVE');
    if (data.type === 'percentage' && data.rate > 100) throw new Error('PERCENTAGE_RATE_EXCEEDS_100');

    const now = new Date().toISOString();
    const commRate: LocalCommissionRate = {
      id: crypto.randomUUID(),
      workspace_id: data.workspaceId,
      user_id: data.userId,
      type: data.type,
      rate: data.rate,
      product_id: data.productId,
      category_id: data.categoryId,
      is_active: true,
      created_at: now,
      updated_at: now,
      _synced: false,
      _dirty: true,
    };

    await db.commission_rates.add(commRate);
    return commRate;
  },

  async getRates(userId: string, workspaceId: string): Promise<CommissionRate[]> {
    return db.commission_rates
      .where('user_id')
      .equals(userId)
      .filter(r => r.workspace_id === workspaceId && r.is_active)
      .toArray();
  },

  async deactivateRate(rateId: string): Promise<void> {
    await db.commission_rates.update(rateId, {
      is_active: false,
      updated_at: new Date().toISOString(),
      _dirty: true,
    });
  },

  /**
   * Books what the seller earns on a stored sale, on the price after discounts. Detailed
   * rates win; without any, the commission percentage of the user account applies.
   */
  async recordForSale(sale: Sale): Promise<CommissionEarned[]> {
    if (!sale.user_id) return [];
    const items = (sale.items ?? []).filter(i => !i.gift_card_number).map(i => ({
      id: i.id,
      product_id: i.product_id,
      price: (i.price_snapshot * i.quantity - (i.discount ?? 0)) / i.quantity,
      quantity: i.quantity,
    }));
    if ((await this.getRates(sale.user_id, sale.workspace_id)).length > 0) {
      // A rate can be bound to a category, which the sale line does not carry
      const products = await db.products.bulkGet(items.map(i => i.product_id));
      const categorised = items.map((item, index) => ({ ...item, category_id: products[index]?.category_id }));
      return this.calculateForSale({ id: sale.id, cashier_id: sale.user_id, workspace_id: sale.workspace_id, items: categorised });
    }
    const rate = (await db.users.get(sale.user_id))?.commission_rate ?? 0;
    if (rate <= 0) return [];
    const earned: LocalCommissionEarned[] = items
      .map(item => ({
        id: crypto.randomUUID(),
        workspace_id: sale.workspace_id,
        user_id: sale.user_id!,
        sale_id: sale.id,
        sale_item_id: item.id,
        product_id: item.product_id,
        amount: roundMoney((item.price * item.quantity * rate) / 100),
        rate_type: 'percentage' as const,
        rate_value: rate,
        status: 'pending' as const,
        created_at: sale.created_at ?? new Date().toISOString(),
        _synced: false,
        _dirty: true,
      }))
      .filter(e => e.amount > 0);
    await db.commission_earned.bulkAdd(earned);
    return earned;
  },

  async calculateForSale(sale: {
    id: string;
    cashier_id: string;
    workspace_id: string;
    items: Array<{
      id: string;
      product_id: string;
      category_id?: string;
      price: number;
      quantity: number;
    }>;
  }): Promise<CommissionEarned[]> {
    const rates = await this.getRates(sale.cashier_id, sale.workspace_id);
    if (rates.length === 0) return [];

    const earned: LocalCommissionEarned[] = [];
    const now = new Date().toISOString();

    for (const rate of rates) {
      const applicableItems = sale.items.filter(item =>
        (!rate.product_id || item.product_id === rate.product_id) &&
        (!rate.category_id || item.category_id === rate.category_id)
      );

      for (const item of applicableItems) {
        let amount = 0;
        switch (rate.type) {
          case 'percentage':
            amount = (item.price * item.quantity * rate.rate) / 100;
            break;
          case 'fixed':
            amount = rate.rate; // flat amount per matching sale line
            break;
          case 'per_unit':
            amount = rate.rate * item.quantity;
            break;
        }

        if (amount > 0) {
          earned.push({
            id: crypto.randomUUID(),
            workspace_id: sale.workspace_id,
            user_id: sale.cashier_id,
            sale_id: sale.id,
            sale_item_id: item.id,
            product_id: item.product_id,
            amount: roundMoney(amount),
            rate_type: rate.type,
            rate_value: rate.rate,
            status: 'pending',
            created_at: now,
            _synced: false,
            _dirty: true,
          });
        }
      }
    }

    if (earned.length > 0) {
      await db.commission_earned.bulkAdd(earned);
    }

    return earned;
  },

  async getSummary(userId: string, workspaceId: string, startDate: string, endDate: string): Promise<{
    totalEarned: number;
    pending: number;
    approved: number;
    paid: number;
    transactionCount: number;
  }> {
    const earned = await db.commission_earned
      .where('user_id')
      .equals(userId)
      .filter(e =>
        e.workspace_id === workspaceId &&
        e.status !== 'cancelled' &&
        (e.created_at || '') >= dayStart(startDate) &&
        (e.created_at || '') <= dayEnd(endDate)
      )
      .toArray();
    const total = (status?: CommissionEarned['status']) =>
      sumMoney(earned.filter(e => !status || e.status === status).map(e => e.amount));

    return {
      totalEarned: total(),
      pending: total('pending'),
      approved: total('approved'),
      paid: total('paid'),
      transactionCount: earned.length,
    };
  },

  async processPayout(data: {
    workspaceId: string;
    userId: string;
    periodStart: string;
    periodEnd: string;
    notes?: string;
  }): Promise<CommissionPayout> {
    // One transaction: two clicks cannot pay twice, and a failure leaves every line open
    return db.transaction('rw', db.commission_earned, db.commission_payouts, async () => {
      const pending = await db.commission_earned
        .where('user_id')
        .equals(data.userId)
        .filter(e =>
          e.workspace_id === data.workspaceId &&
          e.status === 'pending' &&
          (e.created_at || '') >= dayStart(data.periodStart) &&
          (e.created_at || '') <= dayEnd(data.periodEnd)
        )
        .toArray();

      if (pending.length === 0) throw new Error('NO_PENDING_COMMISSIONS');

      const now = new Date().toISOString();
      for (const item of pending) {
        await db.commission_earned.update(item.id, { status: 'paid', _synced: false, _dirty: true });
      }

      const payout: LocalCommissionPayout = {
        id: crypto.randomUUID(),
        workspace_id: data.workspaceId,
        user_id: data.userId,
        amount: sumMoney(pending.map(e => e.amount)),
        period_start: data.periodStart,
        period_end: data.periodEnd,
        status: 'paid',
        paid_at: now,
        notes: data.notes,
        created_at: now,
        _synced: false,
        _dirty: true,
      };

      await db.commission_payouts.add(payout);
      return payout;
    });
  },

  async getPayouts(userId: string, workspaceId: string): Promise<CommissionPayout[]> {
    return db.commission_payouts
      .where('user_id')
      .equals(userId)
      .filter(p => p.workspace_id === workspaceId)
      .reverse()
      .sortBy('created_at');
  },
};

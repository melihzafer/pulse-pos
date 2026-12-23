import { db, type LocalLocation, type LocalSale } from '../database/dexieDb';
import type { Location, SaleItem } from '../types';
import { includedTax, roundMoney, sumMoney } from '../utils/money';
import { giftCardRefunds } from './DrawerService';

export type LocationErrorCode =
  | 'NAME_REQUIRED' | 'NAME_TAKEN' | 'NOT_FOUND' | 'LAST_LOCATION' | 'THIS_TILL' | 'HAS_OPEN_TRANSFERS' | 'HAS_STOCK';

export class LocationError extends Error {
  constructor(readonly code: LocationErrorCode) {
    super(code);
    this.name = 'LocationError';
  }
}

export interface LocationInput {
  id?: string;
  name: string;
  address?: string;
  phone?: string;
  email?: string;
}

export interface LocationFigures {
  location: Location;
  salesCount: number;
  /** What customers paid for goods, VAT included, before refunds */
  sales: number;
  refunds: number;
  /** VAT inside sales minus refunds */
  tax: number;
  /** sales - refunds - tax: what profit is worked out from */
  netRevenue: number;
  /** Cost of the goods that left, minus those returned to the shelf */
  cost: number;
  profit: number;
}

const byAge = (a: Location, b: Location) => (a.created_at ?? '').localeCompare(b.created_at ?? '');
const ofWorkspace = (workspaceId: string) => db.locations.where('workspace_id').equals(workspaceId).filter((l) => !l._deleted);
const lineTotal = (item: SaleItem) => item.price_snapshot * item.quantity - (item.discount ?? 0);

export const LocationService = {
  /** Every location, deactivated ones included, oldest first */
  async listLocations(workspaceId: string): Promise<Location[]> {
    return (await ofWorkspace(workspaceId).toArray()).sort(byAge);
  },

  /** The locations in use */
  async getAllLocations(workspaceId: string): Promise<Location[]> {
    return (await LocationService.listLocations(workspaceId)).filter((l) => l.is_active);
  },

  /** The location this computer stands in: the chosen one while it is in use, else the first */
  async getTillLocation(workspaceId: string, chosenId?: string): Promise<Location> {
    if (chosenId) {
      const chosen = await db.locations.get(chosenId);
      if (chosen && chosen.is_active && !chosen._deleted && chosen.workspace_id === workspaceId) return chosen;
    }
    return LocationService.getOrCreateDefaultLocation(workspaceId);
  },

  /** Adds or changes a location. Names are unique, so lists and reports stay readable. */
  async saveLocation(workspaceId: string, input: LocationInput): Promise<Location> {
    const name = input.name.trim();
    if (!name) throw new LocationError('NAME_REQUIRED');
    const details = {
      name,
      address: input.address?.trim() || undefined,
      phone: input.phone?.trim() || undefined,
      email: input.email?.trim() || undefined,
    };
    return db.transaction('rw', db.locations, async () => {
      const all = await ofWorkspace(workspaceId).toArray();
      if (all.some((l) => l.id !== input.id && l.name.toLocaleLowerCase() === name.toLocaleLowerCase())) {
        throw new LocationError('NAME_TAKEN');
      }
      const now = new Date().toISOString();
      const existing = input.id ? all.find((l) => l.id === input.id) : undefined;
      if (input.id && !existing) throw new LocationError('NOT_FOUND');
      const location: LocalLocation = existing
        ? { ...existing, ...details, currency: 'EUR', updated_at: now, _synced: false, _dirty: true }
        : {
          id: crypto.randomUUID(), workspace_id: workspaceId, ...details,
          timezone: 'Europe/Sofia', currency: 'EUR', is_active: true, created_at: now, _synced: false, _dirty: true,
        };
      await db.locations.put(location);
      return location;
    });
  },

  /**
   * Takes a location out of use. Its past sales stay in the reports. Refused for the last one,
   * for the one this computer stands in, and while stock or unfinished transfers are tied to it.
   */
  async deactivateLocation(workspaceId: string, locationId: string, tillId: string): Promise<void> {
    await db.transaction('rw', [db.locations, db.stock_transfers, db.location_stock, db.products, db.product_variants], async () => {
      const all = await ofWorkspace(workspaceId).toArray();
      const location = all.find((l) => l.id === locationId);
      if (!location) throw new LocationError('NOT_FOUND');
      if (!all.some((l) => l.id !== locationId && l.is_active)) throw new LocationError('LAST_LOCATION');
      if (locationId === tillId) throw new LocationError('THIS_TILL');
      const open = await db.stock_transfers.where('workspace_id').equals(workspaceId)
        .filter((t) => ['requested', 'approved', 'shipped'].includes(t.status)
          && (t.from_location_id === locationId || t.to_location_id === locationId))
        .count();
      if (open > 0) throw new LocationError('HAS_OPEN_TRANSFERS');
      const held = await db.location_stock.where('location_id').equals(locationId).filter((r) => r.quantity !== 0).toArray();
      // Only stock a transfer can still take out stands in the way, not that of hidden or deleted products
      for (const row of held) {
        const product = await db.products.get(row.product_id);
        if (!product || product._deleted) continue;
        const sold = await db.product_variants.where('product_id').equals(row.product_id)
          .filter((v) => !v._deleted && v.is_active !== false).toArray();
        if (row.variant_id ? sold.some((v) => v.id === row.variant_id) : sold.length === 0) throw new LocationError('HAS_STOCK');
      }
      await db.locations.update(locationId, { is_active: false, updated_at: new Date().toISOString(), _synced: false, _dirty: true });
    });
  },

  async activateLocation(locationId: string): Promise<void> {
    await db.locations.update(locationId, { is_active: true, updated_at: new Date().toISOString(), _synced: false, _dirty: true });
  },

  /**
   * Sales, refunds, VAT and cost per location between two moments. Refunds count in the period
   * they were made. Gift cards sold are money in advance and are left out. Sales stored before
   * locations existed count for the first one.
   */
  async getFigures(workspaceId: string, from: Date, to: Date, fallbackTaxRate = 20): Promise<LocationFigures[]> {
    const locations = await LocationService.listLocations(workspaceId);
    if (locations.length === 0) return [];
    const figures = new Map(locations.map((location) => [location.id, {
      location, salesCount: 0, sales: 0, refunds: 0, tax: 0, netRevenue: 0, cost: 0, profit: 0,
    }]));
    const rowFor = (id?: string) => figures.get(id ?? '') ?? figures.get(locations[0].id);
    const inPeriod = (row: { workspace_id?: string }) => (row.workspace_id ?? workspaceId) === workspaceId;

    const sales: LocalSale[] = await db.sales.where('created_at').between(from.toISOString(), to.toISOString(), true, true)
      .filter((s) => inPeriod(s) && s.status !== 'void').toArray();
    const withoutLines = sales.filter((s) => !s.items?.length).map((s) => s.id);
    const lines = withoutLines.length ? await db.sale_items.where('sale_id').anyOf(withoutLines).toArray() : [];
    for (const sale of sales) {
      const row = rowFor(sale.location_id);
      if (!row) continue;
      const items = sale.items?.length ? sale.items : lines.filter((l) => l.sale_id === sale.id);
      const goods = roundMoney(sale.total_amount - sumMoney(items.filter((i) => i.gift_card_number).map(lineTotal)));
      row.salesCount += 1;
      row.sales += goods;
      row.tax += sale.tax_amount ?? includedTax(goods, fallbackTaxRate);
      row.cost += items.filter((i) => !i.gift_card_number).reduce((sum, i) => sum + (i.cost_snapshot ?? 0) * i.quantity, 0);
    }

    const returns = await db.returns.where('created_at').between(from.toISOString(), to.toISOString(), true, true)
      .filter((r) => inPeriod(r) && !r._deleted && r.status === 'completed').toArray();
    const returnItems = returns.length ? await db.return_items.where('return_id').anyOf(returns.map((r) => r.id)).toArray() : [];
    const originals = await db.sales.bulkGet(returns.map((r) => r.original_sale_id));
    const soldLines = await db.sale_items.bulkGet(returnItems.map((r) => r.original_sale_item_id));
    const giftBack = await giftCardRefunds(returns.map((r) => r.id));
    returns.forEach((back, i) => {
      const row = rowFor(back.location_id ?? originals[i]?.location_id);
      if (!row) return;
      row.refunds += back.total_refund - (giftBack.get(back.id) ?? 0);
      row.tax -= back.tax_amount;
      returnItems.forEach((item, j) => {
        // Goods that did not go back on the shelf are still paid for
        if (item.return_id === back.id && item.restock) row.cost -= (soldLines[j]?.cost_snapshot ?? 0) * item.quantity_returned;
      });
    });

    return [...figures.values()].map((row) => {
      const netRevenue = roundMoney(row.sales - row.refunds - row.tax);
      const cost = roundMoney(row.cost);
      return {
        ...row, sales: roundMoney(row.sales), refunds: roundMoney(row.refunds), tax: roundMoney(row.tax),
        netRevenue, cost, profit: roundMoney(netRevenue - cost),
      };
    });
  },

  /**
   * Get or create default location for workspace
   */
  async getOrCreateDefaultLocation(workspaceId: string): Promise<Location> {
    const locations = await ofWorkspace(workspaceId).toArray();

    // The oldest open shop, so the answer does not depend on random ids
    const sorted = locations.sort(byAge);
    const existing = sorted.find((l) => l.is_active) ?? sorted[0];
    if (existing) return existing;

    const defaultLocation: Location = {
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      name: 'Main Store',
      is_active: true,
      timezone: 'Europe/Sofia',
      currency: 'EUR',
      created_at: new Date().toISOString(),
    };

    await db.locations.add({
      ...defaultLocation,
      _synced: false,
      _dirty: true,
    });

    return defaultLocation;
  },
};

import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** A small stand-in for the server: tables keyed by id, with failures on demand. */
const server = vi.hoisted(() => {
  const target = new EventTarget();
  Object.assign(globalThis, {
    window: globalThis,
    addEventListener: target.addEventListener.bind(target),
    dispatchEvent: target.dispatchEvent.bind(target),
  });
  Object.defineProperty(globalThis, 'navigator', { value: { onLine: true }, configurable: true });
  return { configured: true, rows: {} as Record<string, Map<string, any>>, failOnce: new Set<string>(), calls: 0 };
});

vi.mock('../../database/supabaseClient', () => ({
  get isSupabaseConfigured() { return server.configured; },
  supabase: {
    from: (table: string) => ({
      upsert: async (input: any, options: any) => {
        server.calls++;
        if (server.failOnce.delete(table)) return { error: new Error(`${table} failed`) };
        const rows = (server.rows[table] ??= new Map());
        for (const row of [input].flat()) {
          if (!rows.has(row.id)) rows.set(row.id, row);
          else if (!options?.ignoreDuplicates) return { error: new Error('duplicate') };
        }
        return { error: null };
      },
    }),
  },
}));

import { db } from '../../database/dexieDb';
import { SalesService } from '../SalesService';
import { syncService } from '../syncService';

const cola = {
  id: 'cola', workspace_id: 'ws', name: 'Cola', cost_price: 1, sale_price: 2, stock_quantity: 10,
  min_stock_level: 5, is_quick_key: false, age_restricted: false,
};
const sell = () => SalesService.completeSale({
  workspaceId: 'ws', payments: [{ method: 'cash', amount: 2 }], items: [{ id: 'l1', product: cola, quantity: 1, subtotal: 2 }],
});
const sizes = () => Object.fromEntries(Object.entries(server.rows).map(([name, rows]) => [name, rows.size]));

beforeEach(async () => {
  Object.assign(server, { configured: true, rows: {}, calls: 0 });
  server.failOnce.clear();
  await db.delete();
  await db.open();
  await db.products.add(cola);
});

describe('pushChanges', () => {
  it('sends a completed sale once', async () => {
    const { sale } = await sell();
    await syncService.pushChanges();
    await syncService.pushChanges();
    expect(sizes()).toEqual({ sales: 1, sale_items: 1, stock_movements: 1 });
    expect(server.calls).toBe(3);
    expect(await syncService.getSyncStatus()).toMatchObject({ pendingSales: 0, pendingMovements: 0 });
    expect(await db.sales.get(sale.id)).toMatchObject({ _synced: true, _dirty: false });
  });

  it('finishes a sale whose items failed, without duplicating it', async () => {
    const { sale } = await sell();
    server.failOnce.add('sale_items');
    await expect(syncService.pushChanges()).rejects.toThrow('sale_items failed');
    expect(server.rows.sales?.size).toBe(1);
    expect((await db.sales.get(sale.id))?.synced_at).toBe('');

    await syncService.pushChanges();
    expect(sizes()).toEqual({ sales: 1, sale_items: 1, stock_movements: 1 });
    expect((await syncService.getSyncStatus()).pendingSales).toBe(0);
  });

  it('does not let one failing sale hold back the others', async () => {
    await sell();
    await sell();
    server.failOnce.add('sales');
    await expect(syncService.pushChanges()).rejects.toThrow('sales failed');
    expect(await syncService.getSyncStatus()).toMatchObject({ pendingSales: 1, pendingMovements: 0 });
  });

  it('sends rows that were never given a sync time', async () => {
    await db.sales.add({
      id: 'old-sale', workspace_id: 'ws', user_id: 'u1', total_amount: 2, payment_method: 'cash',
      status: 'completed', created_at: '2026-01-01T00:00:00.000Z', items: [], _synced: false, _dirty: true,
    });
    await db.stock_movements.add({
      id: 'old-move', workspace_id: 'ws', product_id: 'cola', quantity_change: -1, reason: 'sale',
      created_at: '2026-01-01T00:00:00.000Z', _synced: false,
    });

    expect(await syncService.getSyncStatus()).toMatchObject({ pendingSales: 1, pendingMovements: 1 });

    await syncService.pushChanges();

    expect(sizes()).toEqual({ sales: 1, stock_movements: 1 });
    expect((await db.sales.get('old-sale'))?.synced_at).toBeTruthy();
    expect((await db.stock_movements.get('old-move'))?.synced_at).toBeTruthy();
    expect(await syncService.getSyncStatus()).toMatchObject({ pendingSales: 0, pendingMovements: 0 });
  });
});

describe('without a backend', () => {
  it('does not start and sends nothing', async () => {
    server.configured = false;
    await sell();
    expect(syncService.startAutoSync()).toBe(false);
    await syncService.syncAll();
    expect(server.calls).toBe(0);
    expect((await syncService.getSyncStatus()).pendingSales).toBe(1);
  });
});

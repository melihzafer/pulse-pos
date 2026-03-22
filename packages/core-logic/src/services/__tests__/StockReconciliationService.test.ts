import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../database/dexieDb', () => ({
  db: {
    stock_reconciliations: {
      where: vi.fn(),
      get: vi.fn(),
      add: vi.fn(),
      update: vi.fn(),
    },
    reconciliation_counts: {
      where: vi.fn(),
      get: vi.fn(),
      bulkAdd: vi.fn(),
      update: vi.fn(),
    },
    stock_adjustments: {
      bulkAdd: vi.fn(),
    },
    products: {
      where: vi.fn(),
      get: vi.fn(),
      update: vi.fn(),
    },
  },
}));

import { StockReconciliationService } from '../StockReconciliationService';
import { db } from '../../database/dexieDb';

const recons = db.stock_reconciliations as any;
const counts = db.reconciliation_counts as any;
const products = db.products as any;
const _adjustments = db.stock_adjustments as any;

function createFilterableResult(data: any[]) {
  return {
    filter: vi.fn().mockImplementation((fn: any) => createFilterableResult(data.filter(fn))),
    first: vi.fn().mockResolvedValue(data[0]),
    toArray: vi.fn().mockResolvedValue(data),
    reverse: vi.fn().mockReturnValue({ sortBy: vi.fn().mockResolvedValue(data) }),
    sortBy: vi.fn().mockResolvedValue(data),
  };
}

describe('StockReconciliationService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('startReconciliation', () => {
    it('creates a reconciliation with counts for all products', async () => {
      recons.where.mockReturnValue({
        equals: vi.fn().mockReturnValue(createFilterableResult([])),
      });
      products.where.mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([
            { id: 'p1', name: 'Product A', stock_quantity: 10, cost_price: 5 },
            { id: 'p2', name: 'Product B', stock_quantity: 20, cost_price: 8 },
          ]),
        }),
      });
      recons.add.mockResolvedValue('rec-id');
      counts.bulkAdd.mockResolvedValue(undefined);

      const result = await StockReconciliationService.startReconciliation({
        workspaceId: 'ws-1',
        startedBy: 'user-1',
      });

      expect(result.status).toBe('in_progress');
      expect(result.total_products).toBe(2);
      expect(counts.bulkAdd).toHaveBeenCalledOnce();
    });

    it('throws if reconciliation already in progress', async () => {
      recons.where.mockReturnValue({
        equals: vi.fn().mockReturnValue(
          createFilterableResult([{ id: 'existing', status: 'in_progress' }])
        ),
      });

      await expect(StockReconciliationService.startReconciliation({
        workspaceId: 'ws-1',
        startedBy: 'user-1',
      })).rejects.toThrow('RECONCILIATION_IN_PROGRESS');
    });
  });

  describe('updateCount', () => {
    it('calculates variance correctly', async () => {
      counts.get.mockResolvedValue({
        id: 'c1', reconciliation_id: 'rec-1', product_id: 'p1',
        system_quantity: 10, counted_quantity: 0, variance: 0, variance_value: 0, cost_price: 5,
      });
      counts.update.mockResolvedValue(1);
      recons.get.mockResolvedValue({ id: 'rec-1' });
      counts.where.mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([
            { id: 'c1', variance: -2, variance_value: -10, counted_at: new Date().toISOString() },
          ]),
        }),
      });
      recons.update.mockResolvedValue(1);

      const result = await StockReconciliationService.updateCount('c1', 8, 'user-1');

      expect(result.variance).toBe(-2);
      expect(result.variance_value).toBe(-10);
    });
  });
});

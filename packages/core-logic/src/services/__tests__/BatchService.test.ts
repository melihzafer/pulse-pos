import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../database/dexieDb', () => ({
  db: {
    product_batches: {
      where: vi.fn(),
      get: vi.fn(),
      add: vi.fn(),
      update: vi.fn(),
    },
    batch_transactions: {
      add: vi.fn(),
    },
  },
}));

import { BatchService } from '../BatchService';
import { db } from '../../database/dexieDb';

const batches = db.product_batches as any;
const batchTxns = db.batch_transactions as any;

function createFilterableResult(data: any[]) {
  return {
    filter: vi.fn().mockImplementation((fn: any) => createFilterableResult(data.filter(fn))),
    toArray: vi.fn().mockResolvedValue(data),
    sortBy: vi.fn().mockResolvedValue(data),
    first: vi.fn().mockResolvedValue(data[0]),
  };
}

describe('BatchService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('addBatch', () => {
    it('creates a batch and records receive transaction', async () => {
      batches.add.mockResolvedValue('batch-id');
      batchTxns.add.mockResolvedValue('tx-id');

      const result = await BatchService.addBatch({
        workspaceId: 'ws-1',
        productId: 'p1',
        quantity: 100,
        cost: 5,
        batchNumber: 'B001',
      });

      expect(result.quantity).toBe(100);
      expect(result.batch_number).toBe('B001');
      expect(result.is_expired).toBe(false);
      expect(batches.add).toHaveBeenCalledOnce();
      expect(batchTxns.add).toHaveBeenCalledOnce();
    });
  });

  describe('consumeFromBatches', () => {
    it('consumes from oldest batch first (FIFO)', async () => {
      const mockBatches = [
        { id: 'b1', quantity: 30, cost: 5, batch_number: 'B001', received_at: '2024-01-01', is_expired: false, is_depleted: false },
        { id: 'b2', quantity: 50, cost: 6, batch_number: 'B002', received_at: '2024-02-01', is_expired: false, is_depleted: false },
      ];
      batches.where.mockReturnValue({
        equals: vi.fn().mockReturnValue(createFilterableResult(mockBatches)),
      });
      batchTxns.add.mockResolvedValue('tx-id');
      batches.update.mockResolvedValue(1);

      const result = await BatchService.consumeFromBatches('p1', 40);

      expect(result.consumed.length).toBe(2);
      expect(result.consumed[0].consumed).toBe(30);
      expect(result.consumed[1].consumed).toBe(10);
      expect(result.shortage).toBe(0);
    });

    it('reports shortage when not enough stock', async () => {
      batches.where.mockReturnValue({
        equals: vi.fn().mockReturnValue(createFilterableResult([
          { id: 'b1', quantity: 10, cost: 5, received_at: '2024-01-01', is_expired: false, is_depleted: false },
        ])),
      });
      batchTxns.add.mockResolvedValue('tx-id');
      batches.update.mockResolvedValue(1);

      const result = await BatchService.consumeFromBatches('p1', 25);

      expect(result.shortage).toBe(15);
    });
  });

  describe('wasteExpiredBatch', () => {
    it('sets quantity to 0 and marks depleted', async () => {
      batches.get.mockResolvedValue({ id: 'b1', quantity: 20 });
      batchTxns.add.mockResolvedValue('tx-id');
      batches.update.mockResolvedValue(1);

      await BatchService.wasteExpiredBatch('b1');

      expect(batches.update).toHaveBeenCalledWith('b1', {
        quantity: 0,
        is_depleted: true,
        _dirty: true,
      });
    });
  });
});

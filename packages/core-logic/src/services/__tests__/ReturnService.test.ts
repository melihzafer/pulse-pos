import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../database/dexieDb', () => ({
  db: {
    returns: {
      where: vi.fn(),
      get: vi.fn(),
      add: vi.fn(),
      update: vi.fn(),
    },
    return_items: {
      where: vi.fn(),
      add: vi.fn(),
    },
    products: {
      get: vi.fn(),
      update: vi.fn(),
    },
  },
}));

vi.mock('../TaxService', () => ({
  TaxService: {
    getTaxRuleForProduct: vi.fn().mockResolvedValue({
      id: 'tax-1',
      rate: 20,
      type: 'exclusive',
    }),
    calculateTax: vi.fn().mockImplementation((amount: number, rule: any) => {
      if (rule.type === 'exclusive') return amount * (rule.rate / 100);
      return amount - amount / (1 + rule.rate / 100);
    }),
  },
}));

import { ReturnService } from '../ReturnService';
import { db } from '../../database/dexieDb';

const returns = db.returns as any;
const returnItems = db.return_items as any;
const products = db.products as any;

describe('ReturnService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('generateReturnNumber', () => {
    it('returns string starting with RET-', () => {
      const result = ReturnService.generateReturnNumber();
      expect(result).toMatch(/^RET-/);
      expect(typeof result).toBe('string');
    });
  });

  describe('createReturn', () => {
    it('creates a return record with calculated totals', async () => {
      const product = { id: 'prod-1', stock_quantity: 10 };
      products.get.mockResolvedValue(product);
      products.update.mockResolvedValue(1);
      returns.add.mockResolvedValue('ret-id');
      returnItems.add.mockResolvedValue('item-id');

      const result = await ReturnService.createReturn({
        workspaceId: 'ws-1',
        originalSaleId: 'sale-1',
        userId: 'user-1',
        reason: 'defective',
        items: [
          {
            originalSaleItemId: 'si-1',
            productId: 'prod-1',
            productName: 'Widget',
            quantityReturned: 2,
            unitPrice: 10,
          },
        ],
        refundMethod: 'cash',
      });

      // subtotal = 2 * 10 = 20, tax = 20 * 0.2 = 4, total = 24
      expect(result.subtotal).toBe(20);
      expect(result.tax_amount).toBe(4);
      expect(result.total_refund).toBe(24);
      expect(result.status).toBe('pending');
      expect(returns.add).toHaveBeenCalledOnce();
      expect(returnItems.add).toHaveBeenCalledOnce();

      // Restock: 10 + 2 = 12
      expect(products.update).toHaveBeenCalledWith(
        'prod-1',
        expect.objectContaining({ stock_quantity: 12 }),
      );
    });
  });

  describe('rejectReturn', () => {
    it('reverses restocked inventory', async () => {
      const returnRecord = { id: 'ret-1', status: 'pending' };
      const items = [
        {
          id: 'item-1',
          return_id: 'ret-1',
          product_id: 'prod-1',
          quantity_returned: 3,
          restock: true,
        },
        {
          id: 'item-2',
          return_id: 'ret-1',
          product_id: 'prod-2',
          quantity_returned: 1,
          restock: false,
        },
      ];

      returns.get.mockResolvedValue(returnRecord);
      returnItems.where.mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(items),
        }),
      });
      products.get.mockResolvedValue({ id: 'prod-1', stock_quantity: 15 });
      products.update.mockResolvedValue(1);
      returns.update.mockResolvedValue(1);

      await ReturnService.rejectReturn('ret-1');

      // Only prod-1 reversed (restock=true): 15 - 3 = 12
      expect(products.update).toHaveBeenCalledTimes(1);
      expect(products.update).toHaveBeenCalledWith(
        'prod-1',
        expect.objectContaining({ stock_quantity: 12 }),
      );

      expect(returns.update).toHaveBeenCalledWith(
        'ret-1',
        expect.objectContaining({ status: 'rejected' }),
      );
    });
  });
});

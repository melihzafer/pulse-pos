import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../database/dexieDb', () => ({
  db: {
    tax_rules: {
      where: vi.fn(),
      get: vi.fn(),
      add: vi.fn(),
      update: vi.fn(),
      count: vi.fn(),
      toArray: vi.fn(),
    },
  },
}));

import { TaxService } from '../TaxService';
import { db } from '../../database/dexieDb';

const taxRules = db.tax_rules as any;

describe('TaxService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('calculateTax', () => {
    it('calculates exclusive tax as amount * rate/100', () => {
      const rule = { rate: 20, type: 'exclusive' } as any;
      expect(TaxService.calculateTax(100, rule)).toBe(20);
      expect(TaxService.calculateTax(50, rule)).toBe(10);
      expect(TaxService.calculateTax(0, rule)).toBe(0);
    });

    it('calculates inclusive tax as amount - amount/(1+rate/100)', () => {
      const rule = { rate: 20, type: 'inclusive' } as any;
      // 120 - 120/(1+0.2) = 120 - 100 = 20
      expect(TaxService.calculateTax(120, rule)).toBeCloseTo(20, 2);
      // 60 - 60/1.2 = 60 - 50 = 10
      expect(TaxService.calculateTax(60, rule)).toBeCloseTo(10, 2);
    });
  });

  describe('initializeDefaultTaxRules', () => {
    it('creates a default rule when none exist', async () => {
      taxRules.where.mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([]),
        }),
      });
      taxRules.add.mockResolvedValue('new-id');

      await TaxService.initializeDefaultTaxRules('ws-1');

      expect(taxRules.add).toHaveBeenCalledOnce();
      const added = taxRules.add.mock.calls[0][0];
      expect(added).toMatchObject({
        workspace_id: 'ws-1',
        rate: 20,
        type: 'exclusive',
        is_default: true,
        is_active: true,
        name: 'Default Tax (20%)',
        priority: 0,
      });
      expect(added.id).toBeDefined();
    });

    it('does NOT create when rules already exist', async () => {
      taxRules.where.mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue([{ id: 'existing-rule' }]),
        }),
      });

      await TaxService.initializeDefaultTaxRules('ws-1');

      expect(taxRules.add).not.toHaveBeenCalled();
    });
  });

  describe('getTaxRuleForProduct', () => {
    function setupRules(rules: any[]) {
      taxRules.where.mockReturnValue({
        equals: vi.fn().mockReturnValue({
          filter: vi.fn().mockImplementation((fn: Function) => ({
            toArray: vi.fn().mockResolvedValue(rules.filter(fn as any)),
          })),
        }),
      });
    }

    it('returns product-specific rule over default', async () => {
      setupRules([
        { id: 'default', applies_to: 'all', is_default: true, is_active: true },
        { id: 'product-rule', applies_to: 'product', product_id: 'p1', is_active: true },
      ]);

      const result = await TaxService.getTaxRuleForProduct('ws-1', 'p1');
      expect(result?.id).toBe('product-rule');
    });

    it('returns category rule when no product rule', async () => {
      setupRules([
        { id: 'default', applies_to: 'all', is_default: true, is_active: true },
        { id: 'cat-rule', applies_to: 'category', category_id: 'c1', is_active: true },
      ]);

      const result = await TaxService.getTaxRuleForProduct('ws-1', 'p-unknown', 'c1');
      expect(result?.id).toBe('cat-rule');
    });

    it('returns default rule as fallback', async () => {
      setupRules([
        { id: 'default', applies_to: 'all', is_default: true, is_active: true },
      ]);

      const result = await TaxService.getTaxRuleForProduct('ws-1', 'p-unknown');
      expect(result?.id).toBe('default');
    });
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../database/dexieDb', () => ({
  db: {
    product_variants: {
      where: vi.fn(),
      get: vi.fn(),
      add: vi.fn(),
      update: vi.fn(),
      bulkAdd: vi.fn(),
    },
    variant_attributes: {
      where: vi.fn(),
      bulkAdd: vi.fn(),
      bulkDelete: vi.fn(),
    },
  },
}));

import { VariantService } from '../VariantService';
import { db } from '../../database/dexieDb';

const variants = db.product_variants as any;
const _attrs = db.variant_attributes as any;

function createFilterableResult(data: any[]) {
  return {
    filter: vi.fn().mockImplementation((fn: any) => createFilterableResult(data.filter(fn))),
    toArray: vi.fn().mockResolvedValue(data),
    first: vi.fn().mockResolvedValue(data[0]),
    sortBy: vi.fn().mockResolvedValue(data),
  };
}

describe('VariantService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('createVariant', () => {
    it('creates a variant with generated id and timestamps', async () => {
      variants.add.mockResolvedValue('v-id');

      const result = await VariantService.createVariant({
        workspace_id: 'ws-1',
        product_id: 'prod-1',
        name: 'Red / XL',
        attributes: { color: 'Red', size: 'XL' },
        cost_price: 10,
        sale_price: 20,
        stock_quantity: 0,
        min_stock_level: 5,
        is_active: true,
      });

      expect(result.name).toBe('Red / XL');
      expect(result.product_id).toBe('prod-1');
      expect(result.id).toBeDefined();
      expect(variants.add).toHaveBeenCalledOnce();
    });
  });

  describe('getVariantsByProduct', () => {
    it('returns active, non-deleted variants', async () => {
      const mockVariants = [
        { id: 'v1', product_id: 'p1', name: 'Red', is_active: true, _deleted: false },
        { id: 'v2', product_id: 'p1', name: 'Blue', is_active: true },
      ];
      variants.where.mockReturnValue({
        equals: vi.fn().mockReturnValue(createFilterableResult(mockVariants)),
      });

      const result = await VariantService.getVariantsByProduct('p1');
      expect(result.length).toBe(2);
    });
  });

  describe('resolveVariant', () => {
    it('finds a variant matching exact attributes', async () => {
      const mockVariants = [
        { id: 'v1', attributes: { color: 'Red', size: 'M' }, is_active: true },
        { id: 'v2', attributes: { color: 'Blue', size: 'M' }, is_active: true },
      ];
      variants.where.mockReturnValue({
        equals: vi.fn().mockReturnValue(createFilterableResult(mockVariants)),
      });

      const result = await VariantService.resolveVariant('p1', { color: 'Red', size: 'M' });
      expect(result?.id).toBe('v1');
    });
  });

  describe('_cartesianProduct', () => {
    it('generates all combinations', () => {
      const result = VariantService._cartesianProduct([
        [{ name: 'color', value: 'Red' }, { name: 'color', value: 'Blue' }],
        [{ name: 'size', value: 'S' }, { name: 'size', value: 'M' }],
      ]);
      expect(result.length).toBe(4);
    });
  });
});

import { db, LocalProductVariant, LocalVariantAttribute } from '../database/dexieDb';
import type { ProductVariant, VariantAttribute } from '../types';

export const VariantService = {
  async createVariant(data: Omit<ProductVariant, 'id' | 'created_at' | 'updated_at'>): Promise<ProductVariant> {
    const now = new Date().toISOString();
    const variant: LocalProductVariant = {
      ...data,
      id: crypto.randomUUID(),
      created_at: now,
      updated_at: now,
      _synced: false,
      _dirty: true,
    };
    await db.product_variants.add(variant);
    return variant;
  },

  async updateVariant(id: string, data: Partial<Pick<ProductVariant, 'name' | 'sku' | 'barcode' | 'cost_price' | 'sale_price' | 'stock_quantity' | 'min_stock_level' | 'is_active' | 'attributes'>>): Promise<void> {
    await db.product_variants.update(id, {
      ...data,
      updated_at: new Date().toISOString(),
      _dirty: true,
    });
  },

  async deleteVariant(id: string): Promise<void> {
    await db.product_variants.update(id, { _deleted: true, _dirty: true });
  },

  async getVariant(id: string): Promise<ProductVariant | undefined> {
    return db.product_variants.get(id);
  },

  async getVariantsByProduct(productId: string): Promise<ProductVariant[]> {
    return db.product_variants
      .where('product_id')
      .equals(productId)
      .filter(v => !v._deleted && v.is_active)
      .toArray();
  },

  async resolveVariant(productId: string, attributes: Record<string, string>): Promise<ProductVariant | undefined> {
    const variants = await db.product_variants
      .where('product_id')
      .equals(productId)
      .filter(v => !v._deleted && v.is_active)
      .toArray();

    return variants.find(v => {
      const vAttrs = v.attributes || {};
      const keys = Object.keys(attributes);
      return keys.every(k => vAttrs[k] === attributes[k]);
    });
  },

  async adjustVariantStock(id: string, quantityChange: number): Promise<void> {
    const variant = await db.product_variants.get(id);
    if (!variant) throw new Error('VARIANT_NOT_FOUND');
    await db.product_variants.update(id, {
      stock_quantity: variant.stock_quantity + quantityChange,
      updated_at: new Date().toISOString(),
      _dirty: true,
    });
  },

  // Variant Attributes (defines what attributes a product can have)
  async setProductAttributes(productId: string, workspaceId: string, attrs: Array<{ name: string; values: string[] }>): Promise<VariantAttribute[]> {
    // Remove existing
    const existing = await db.variant_attributes
      .where('product_id')
      .equals(productId)
      .toArray();
    await db.variant_attributes.bulkDelete(existing.map(a => a.id));

    const results: LocalVariantAttribute[] = attrs.map((a, i) => ({
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      product_id: productId,
      attribute_name: a.name,
      attribute_values: a.values,
      display_order: i,
      _synced: false,
      _dirty: true,
    }));

    await db.variant_attributes.bulkAdd(results);
    return results;
  },

  async getProductAttributes(productId: string): Promise<VariantAttribute[]> {
    return db.variant_attributes
      .where('product_id')
      .equals(productId)
      .sortBy('display_order');
  },

  async generateVariantMatrix(productId: string, workspaceId: string, basePrice: number, baseCost: number): Promise<ProductVariant[]> {
    const attributes = await this.getProductAttributes(productId);
    if (attributes.length === 0) return [];

    const combinations = this._cartesianProduct(
      attributes.map(a => a.attribute_values.map(v => ({ name: a.attribute_name, value: v })))
    );

    const existing = await this.getVariantsByProduct(productId);
    const newVariants: ProductVariant[] = [];

    for (const combo of combinations) {
      const attrs: Record<string, string> = {};
      combo.forEach((c: { name: string; value: string }) => { attrs[c.name] = c.value; });

      const existingMatch = existing.find(v => {
        const vAttrs = v.attributes || {};
        return Object.keys(attrs).every(k => vAttrs[k] === attrs[k]);
      });

      if (!existingMatch) {
        const name = combo.map((c: { name: string; value: string }) => c.value).join(' / ');
        const variant = await this.createVariant({
          workspace_id: workspaceId,
          product_id: productId,
          name,
          attributes: attrs,
          cost_price: baseCost,
          sale_price: basePrice,
          stock_quantity: 0,
          min_stock_level: 5,
          is_active: true,
        });
        newVariants.push(variant);
      }
    }

    return newVariants;
  },

  _cartesianProduct(arrays: any[][]): any[][] {
    return arrays.reduce(
      (acc, arr) => acc.flatMap(combo => arr.map(item => [...combo, item])),
      [[]] as any[][]
    );
  },
};

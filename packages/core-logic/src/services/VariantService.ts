import { db, LocalProductVariant, LocalVariantAttribute } from '../database/dexieDb';
import type { ProductVariant, VariantAttribute } from '../types';
import { roundMoney } from '../utils/money';
import { trimBatchesToStock, StockService } from './StockService';

export interface AttributeDefinition {
  name: string;
  values: string[];
}

export interface VariantChange {
  id: string;
  sku?: string;
  barcode?: string;
  cost_price?: number;
  sale_price?: number;
  stock_quantity?: number;
  min_stock_level?: number;
  is_active?: boolean;
}

export interface StockShare {
  /** Variant name, so that variants which do not exist yet can receive stock too */
  variant: string;
  quantity: number;
}

interface StockActor {
  userId?: string;
  locationId?: string;
  /** Written on the movements that carry stock from one place to another */
  note?: string;
}

export interface SaveAttributesOptions {
  /** Variants that no longer match the options */
  switchOff?: string[];
  /** Where stock that no variant on sale holds should go */
  shares?: StockShare[];
  by?: StockActor;
}

/** A barcode or SKU that something else in the catalogue already uses. */
export class CodeTakenError extends Error {
  constructor(
    public field: 'barcode' | 'sku',
    public code: string,
    /** Name of the product or variant that has it */
    public owner: string,
    /** The variant that could not be saved */
    public variantId?: string,
  ) {
    super('CODE_TAKEN');
  }
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const unique = (values: string[]) =>
  values.map((v) => v.trim()).filter((v, i, all) => v !== '' && all.findIndex((other) => same(other, v)) === i);

const matches = (variant: ProductVariant, combination: Record<string, string>) => {
  const own = Object.entries(variant.attributes ?? {});
  return own.length === Object.keys(combination).length
    && Object.entries(combination).every(([name, value]) => own.some(([n, v]) => same(n, name) && same(v, value)));
};

/** Whether a variant is one of the combinations these options describe */
const fits = (variant: ProductVariant, attrs: AttributeDefinition[]) => {
  const own = Object.entries(variant.attributes ?? {});
  return own.length === attrs.length
    && attrs.every((a) => own.some(([name, value]) => same(name, a.name) && a.values.some((v) => same(v, value))));
};

const roundQuantity = (quantity: number) => Math.round(quantity * 1000) / 1000;

const stockTables = () => [db.products, db.product_variants, db.stock_movements, db.product_batches, db.batch_transactions];

const variantsOf = (productId: string) => db.product_variants.where('product_id').equals(productId).filter(v => !v._deleted).toArray();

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

  async updateVariant(id: string, data: Partial<Pick<ProductVariant, 'name' | 'sku' | 'barcode' | 'cost_price' | 'sale_price' | 'min_stock_level' | 'is_active' | 'attributes'>>): Promise<void> {
    await db.product_variants.update(id, {
      ...data,
      updated_at: new Date().toISOString(),
      _synced: false,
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
    const variants = await this.getVariantsByProduct(productId);
    return variants.find(v => {
      const vAttrs = v.attributes || {};
      return Object.keys(attributes).every(k => vAttrs[k] === attributes[k]);
    });
  },

  async adjustVariantStock(id: string, quantityChange: number): Promise<void> {
    const variant = await db.product_variants.get(id);
    if (!variant) throw new Error('VARIANT_NOT_FOUND');
    await StockService.adjustStock({ productId: variant.product_id, variantId: id, quantityChange, reason: 'counting_error' });
  },

  /**
   * Who already uses a barcode or SKU: a product, an extra (multi-pack) barcode or a variant.
   * Deleted records and switched-off variants have let go of their codes.
   */
  async findCodeOwner(field: 'barcode' | 'sku', code: string, ignore: { productId?: string; variantId?: string } = {}): Promise<string | undefined> {
    const wanted = code.trim();
    if (!wanted) return undefined;

    const product = await db.products.filter(p => !p._deleted && p.id !== ignore.productId && same(p[field] ?? '', wanted)).first();
    if (product) return product.name;

    const variant = await db.product_variants
      .filter(v => !v._deleted && v.is_active && v.id !== ignore.variantId && same(v[field] ?? '', wanted))
      .first();
    if (variant) {
      const parent = await db.products.get(variant.product_id);
      if (parent && !parent._deleted) return `${parent.name} (${variant.name})`;
    }

    if (field === 'barcode') {
      const extras = await db.product_barcodes.filter(b => !b._deleted && b.product_id !== ignore.productId && same(b.barcode, wanted)).toArray();
      for (const extra of extras) {
        const parent = await db.products.get(extra.product_id);
        if (parent && !parent._deleted) return parent.name;
      }
    }
    return undefined;
  },

  // Variant Attributes (defines what attributes a product can have)
  async setProductAttributes(productId: string, workspaceId: string, attrs: AttributeDefinition[]): Promise<VariantAttribute[]> {
    // Remove existing
    const existing = await db.variant_attributes
      .where('product_id')
      .equals(productId)
      .toArray();
    await db.variant_attributes.bulkDelete(existing.map(a => a.id));

    const results: LocalVariantAttribute[] = this.cleanAttributes(attrs).map((a, i) => ({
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

  /** Trims names and values and drops repeats, however they are capitalised. */
  cleanAttributes(attrs: AttributeDefinition[]): AttributeDefinition[] {
    const result: AttributeDefinition[] = [];
    for (const { name, values } of attrs) {
      const known = result.find((a) => same(a.name, name));
      if (known) known.values = unique([...known.values, ...values]);
      else if (name.trim()) result.push({ name: name.trim(), values: unique(values) });
    }
    return result.filter((a) => a.values.length > 0);
  },

  /** The combinations of these attributes that no variant covers yet, switched-off ones included. */
  missingCombinations(attrs: AttributeDefinition[], existing: ProductVariant[]): Record<string, string>[] {
    const clean = this.cleanAttributes(attrs);
    if (clean.length === 0) return [];
    return this._cartesianProduct(clean.map(a => a.values.map(value => [a.name, value] as const)))
      .map((pairs) => Object.fromEntries(pairs))
      .filter((combination) => !existing.some((v) => matches(v, combination)));
  },

  /** Variants on sale that the options no longer describe */
  staleVariants(attrs: AttributeDefinition[], existing: ProductVariant[]): ProductVariant[] {
    const clean = this.cleanAttributes(attrs);
    return existing.filter((v) => v.is_active && !fits(v, clean));
  },

  /**
   * Switched-off variants that come back because an option or value is added again.
   * Variants switched off by hand still match the saved options and stay off.
   */
  returningVariants(saved: AttributeDefinition[], next: AttributeDefinition[], existing: ProductVariant[]): ProductVariant[] {
    const before = this.cleanAttributes(saved);
    const after = this.cleanAttributes(next);
    return existing.filter((v) => !v.is_active && fits(v, after) && !fits(v, before));
  },

  /**
   * Stock of a product with variants that the register cannot sell: what is still counted on the
   * product itself and what sits on switched-off variants.
   */
  unassignedStock(product: { stock_quantity?: number }, variants: ProductVariant[]): number {
    const off = variants.filter((v) => !v.is_active).reduce((sum, v) => sum + Math.max(v.stock_quantity, 0), 0);
    return roundQuantity(Math.max(product.stock_quantity ?? 0, 0) + off);
  },

  /** Price, cost and minimum for a new variant: what the others agree on, otherwise the product's */
  newVariantDefaults(
    product: { sale_price: number; cost_price: number; min_stock_level?: number },
    existing: ProductVariant[],
  ): { sale_price: number; cost_price: number; min_stock_level: number } {
    const active = existing.filter((v) => v.is_active);
    const shared = (key: 'sale_price' | 'cost_price' | 'min_stock_level', fallback: number) =>
      active.length > 0 && active.every((v) => v[key] === active[0][key]) ? active[0][key] : fallback;
    return {
      sale_price: shared('sale_price', product.sale_price),
      cost_price: shared('cost_price', product.cost_price),
      min_stock_level: shared('min_stock_level', product.min_stock_level ?? 5),
    };
  },

  /** Hands unassigned stock to variants on sale. Every step is written as a movement. */
  async moveStock(productId: string, shares: StockShare[], by: StockActor = {}): Promise<void> {
    await db.transaction('rw', stockTables(), async () => {
      const product = await db.products.get(productId);
      if (!product) throw new Error('Product not found');
      const variants = await variantsOf(productId);
      const wanted = shares.filter((s) => s.quantity !== 0);
      const total = roundQuantity(wanted.reduce((sum, s) => sum + s.quantity, 0));
      if (wanted.some((s) => !(s.quantity > 0)) || total > this.unassignedStock(product, variants)) throw new Error('NOT_ENOUGH_STOCK');

      await this._takeUnassigned(productId, total, by);
      for (const share of wanted) {
        const target = variants.find((v) => v.is_active && v.name === share.variant);
        if (!target) throw new Error('VARIANT_NOT_FOUND');
        await StockService.adjustStock({
          productId, variantId: target.id, quantityChange: share.quantity, reason: 'other', notes: by.note,
          userId: by.userId, locationId: by.locationId,
        });
      }
    });
  },

  /** Removes stock from the product first, then from switched-off variants */
  async _takeUnassigned(productId: string, quantity: number, by: StockActor): Promise<void> {
    const product = await db.products.get(productId);
    const sources = [
      { variantId: undefined as string | undefined, stock: product?.stock_quantity ?? 0 },
      ...(await variantsOf(productId)).filter((v) => !v.is_active).map((v) => ({ variantId: v.id as string | undefined, stock: v.stock_quantity })),
    ];
    let left = quantity;
    for (const { variantId, stock } of sources) {
      const taken = roundQuantity(Math.min(left, Math.max(stock, 0)));
      if (taken <= 0) continue;
      await StockService.adjustStock({
        productId, variantId, quantityChange: -taken, reason: 'other', notes: by.note,
        userId: by.userId, locationId: by.locationId,
      });
      left = roundQuantity(left - taken);
    }
    // What moved onto variants is no longer held by the product's batches
    const rest = (await db.products.get(productId))?.stock_quantity ?? 0;
    await trimBatchesToStock(productId, rest, { userId: by.userId, reason: 'other', notes: by.note });
  },

  /** A product whose variants are all switched off is a plain product again and gets their stock back */
  async _returnStockIfPlain(productId: string, by: StockActor): Promise<void> {
    const variants = await variantsOf(productId);
    if (variants.some((v) => v.is_active)) return;
    for (const variant of variants) {
      const quantity = variant.stock_quantity;
      if (!(quantity > 0)) continue;
      const shared = { productId, reason: 'other' as const, notes: by.note, userId: by.userId, locationId: by.locationId };
      await StockService.adjustStock({ ...shared, variantId: variant.id, quantityChange: -quantity });
      await StockService.adjustStock({ ...shared, quantityChange: quantity });
    }
  },

  async generateVariantMatrix(productId: string, workspaceId: string, basePrice: number, baseCost: number, minStock = 5): Promise<ProductVariant[]> {
    return db.transaction('rw', db.product_variants, db.variant_attributes, async () => {
      const attributes = (await this.getProductAttributes(productId)).map(a => ({ name: a.attribute_name, values: a.attribute_values }));
      const existing = await db.product_variants.where('product_id').equals(productId).filter(v => !v._deleted).toArray();
      const created: ProductVariant[] = [];

      for (const combination of this.missingCombinations(attributes, existing)) {
        created.push(await this.createVariant({
          workspace_id: workspaceId,
          product_id: productId,
          name: Object.values(combination).join(' / '),
          attributes: combination,
          cost_price: baseCost,
          sale_price: basePrice,
          stock_quantity: 0,
          min_stock_level: minStock,
          is_active: true,
        }));
      }
      return created;
    });
  },

  /**
   * Saves the attributes, creates the variants they ask for, switches off the ones named and moves
   * stock onto the variants, together or not at all. Returns the new variants.
   */
  async saveAttributes(
    product: { id: string; workspace_id: string; sale_price: number; cost_price: number; min_stock_level?: number },
    attrs: AttributeDefinition[],
    { switchOff = [], shares = [], by = {} }: SaveAttributesOptions = {},
  ): Promise<ProductVariant[]> {
    const tables = [...stockTables(), db.variant_attributes, db.product_barcodes];
    return db.transaction('rw', tables, async () => {
      const saved = (await this.getProductAttributes(product.id)).map((a) => ({ name: a.attribute_name, values: a.attribute_values }));
      const existing = await variantsOf(product.id);
      // Only variants of this product may be switched off, and nothing is written otherwise
      if (switchOff.some((id) => !existing.some((variant) => variant.id === id))) throw new Error('VARIANT_NOT_FOUND');
      const defaults = this.newVariantDefaults(product, existing);
      const returning = this.returningVariants(saved, attrs, existing);

      await this.setProductAttributes(product.id, product.workspace_id, attrs);
      for (const id of switchOff) await this.updateVariant(id, { is_active: false });
      for (const variant of returning) {
        // Something else may have taken its codes while it was off
        const barcodeTaken = await this.findCodeOwner('barcode', variant.barcode ?? '', { variantId: variant.id });
        const skuTaken = await this.findCodeOwner('sku', variant.sku ?? '', { variantId: variant.id });
        await this.updateVariant(variant.id, { is_active: true, ...(barcodeTaken && { barcode: '' }), ...(skuTaken && { sku: '' }) });
      }
      const created = await this.generateVariantMatrix(product.id, product.workspace_id, defaults.sale_price, defaults.cost_price, defaults.min_stock_level);

      if (shares.length > 0) await this.moveStock(product.id, shares, by);
      await this._returnStockIfPlain(product.id, by);
      return created;
    });
  },

  /** Saves a whole set of table edits at once. Stock changes are logged as movements. */
  async saveVariants(productId: string, changes: VariantChange[], by: StockActor = {}): Promise<void> {
    const { note, ...actor } = by;
    const tables = [db.products, db.product_variants, db.product_barcodes, db.stock_movements, db.product_batches, db.batch_transactions];
    await db.transaction('rw', tables, async () => {
      // Only variants of this product may be changed, and nothing is written otherwise
      const own = new Set((await variantsOf(productId)).map((variant) => variant.id));
      if (changes.some((change) => !own.has(change.id))) throw new Error('VARIANT_NOT_FOUND');
      for (const { id, stock_quantity, sale_price, cost_price, ...change } of changes) {
        await this.updateVariant(id, {
          ...change,
          ...(change.sku !== undefined && { sku: change.sku.trim() }),
          ...(change.barcode !== undefined && { barcode: change.barcode.trim() }),
          ...(sale_price !== undefined && { sale_price: roundMoney(sale_price) }),
          ...(cost_price !== undefined && { cost_price: roundMoney(cost_price) }),
        });
        if (stock_quantity !== undefined) {
          await StockService.adjustStock({ productId, variantId: id, setTo: stock_quantity, reason: 'counting_error', ...actor });
        }
      }
      await this._returnStockIfPlain(productId, { ...actor, note });
      await this._copySharedFigures(productId);

      // Checked after writing, so two variants may swap codes in one save
      for (const { id } of changes) {
        const variant = await db.product_variants.get(id);
        if (!variant?.is_active) continue;
        for (const field of ['barcode', 'sku'] as const) {
          const code = variant[field] ?? '';
          const owner = await this.findCodeOwner(field, code, { variantId: id });
          if (owner) throw new CodeTakenError(field, code, owner, id);
        }
      }
    });
  },

  /**
   * When every variant on sale has the same price or cost, the product takes it too, so that
   * shelf labels and anything else that reads the product show what the register charges.
   */
  async _copySharedFigures(productId: string): Promise<void> {
    const product = await db.products.get(productId);
    const active = (await variantsOf(productId)).filter((v) => v.is_active);
    if (!product || active.length === 0) return;
    const figures: { sale_price?: number; cost_price?: number } = {};
    for (const key of ['sale_price', 'cost_price'] as const) {
      const value = active[0][key];
      if (value !== product[key] && active.every((v) => v[key] === value)) figures[key] = value;
    }
    if (Object.keys(figures).length === 0) return;
    await db.products.update(productId, { ...figures, updated_at: new Date().toISOString(), _synced: false, _dirty: true });
  },

  _cartesianProduct<T>(arrays: T[][]): T[][] {
    return arrays.reduce<T[][]>(
      (acc, arr) => acc.flatMap(combo => arr.map(item => [...combo, item])),
      [[]]
    );
  },
};

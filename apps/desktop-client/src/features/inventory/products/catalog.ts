import { useLiveQuery } from 'dexie-react-hooks';
import { CodeTakenError, StockService, VariantService, db, roundMoney } from '@pulse/core-logic';
import type { Product, ProductBarcode, ProductVariant } from '@pulse/core-logic';
import { locale, parseAmount } from '../../../lib/format';

export interface ProductRow {
  product: Product;
  /** Switched-on variants. When there are any, stock is counted on them. */
  variants: ProductVariant[];
  extraBarcodes: ProductBarcode[];
  /** What can be sold: on the variants when there are any */
  stock: number;
  /** Counted, but on no variant that is on sale, so the register cannot sell it */
  unassigned: number;
  low: boolean;
  out: boolean;
  /** What the register charges and what it cost, taken from the variants when there are any */
  cost: Range;
  price: Range;
  /** Percent of the price that is profit. Unknown without a cost and a price. */
  margin?: Range;
  valueAtCost: number;
  valueAtPrice: number;
}

export interface Range {
  min: number;
  max: number;
}

const rangeOf = (values: number[]): Range => ({ min: Math.min(...values), max: Math.max(...values) });

export const rangeText = ({ min, max }: Range, format: (value: number) => string) =>
  min === max ? format(min) : `${format(min)} – ${format(max)}`;

export const marginPercent = (cost: number, price: number) => (cost > 0 && price > 0 ? ((price - cost) / price) * 100 : undefined);

/** A counted quantity, with up to three decimals for weighed goods. NaN for anything else. */
export const parseQuantity = (text: string): number => {
  const clean = text.trim().replace(',', '.');
  return /^(\d+\.?\d{0,3}|\.\d{1,3})$/.test(clean) ? Number(clean) : NaN;
};

/** An amount as it is put back into a text field, with the decimal mark of the app language */
export const amountText = (value: number) =>
  value.toLocaleString(locale(), { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: false });

export const quantityText = (value: number) => value.toLocaleString(locale(), { maximumFractionDigits: 3, useGrouping: false });

export const isAmount = (text: string) => !Number.isNaN(parseAmount(text));

const toRow = (product: Product, all: ProductVariant[], extraBarcodes: ProductBarcode[]): ProductRow => {
  const variants = all.filter((v) => v.is_active);
  const sellable = variants.length ? variants : [{ ...product, stock_quantity: product.stock_quantity ?? 0 }];
  const stock = Math.round(sellable.reduce((sum, v) => sum + v.stock_quantity, 0) * 1000) / 1000;
  const unassigned = variants.length ? VariantService.unassignedStock(product, all) : 0;
  const low = variants.length
    ? variants.some((v) => v.stock_quantity <= v.min_stock_level)
    : stock <= (product.min_stock_level ?? 0);
  const margins = sellable.flatMap((v) => marginPercent(v.cost_price, v.sale_price) ?? []);
  // Unassigned stock is still on the shelf, so it keeps counting towards the stock value
  const value = (key: 'cost_price' | 'sale_price') => roundMoney(
    sellable.reduce((sum, v) => sum + Math.max(v.stock_quantity, 0) * v[key], unassigned * product[key]),
  );
  return {
    product, variants, extraBarcodes, stock, unassigned, low, out: stock <= 0,
    cost: rangeOf(sellable.map((v) => v.cost_price)),
    price: rangeOf(sellable.map((v) => v.sale_price)),
    margin: margins.length ? rangeOf(margins) : undefined,
    valueAtCost: value('cost_price'),
    valueAtPrice: value('sale_price'),
  };
};

const groupByProduct = <T extends { product_id: string }>(items: T[]) => {
  const groups = new Map<string, T[]>();
  for (const item of items) groups.set(item.product_id, [...(groups.get(item.product_id) ?? []), item]);
  return groups;
};

/** Every product that is not deleted. Undefined while loading. */
export function useProductRows(): ProductRow[] | undefined {
  return useLiveQuery(async () => {
    const [products, variants, barcodes] = await Promise.all([
      db.products.filter((p) => !p._deleted).toArray(),
      db.product_variants.filter((v) => !v._deleted).toArray(),
      db.product_barcodes.filter((b) => !b._deleted).toArray(),
    ]);
    const byVariant = groupByProduct(variants);
    const byBarcode = groupByProduct(barcodes);
    return products
      .map((p) => toRow(p, byVariant.get(p.id) ?? [], byBarcode.get(p.id) ?? []))
      .sort((a, b) => a.product.name.localeCompare(b.product.name));
  });
}

export interface ExtraBarcode {
  id?: string;
  barcode: string;
  multiplier: number;
}

export interface ProductDraft {
  name: string;
  barcode: string;
  sku: string;
  cost_price: number;
  sale_price: number;
  min_stock_level: number;
  is_quick_key: boolean;
  age_restricted: boolean;
}

interface SaveContext {
  /** Set when an existing product is edited */
  id?: string;
  workspaceId: string;
  /** Only used for a new product. Existing stock changes through an adjustment. */
  openingStock: number;
  openingNote: string;
  userId?: string;
  locationId?: string;
}

/** Saves the product, its extra barcodes and, for a new one, its opening stock together. */
export async function saveProduct(draft: ProductDraft, extras: ExtraBarcode[], context: SaveContext): Promise<string> {
  const now = new Date().toISOString();
  const id = context.id ?? crypto.randomUUID();
  const tables = [db.products, db.product_barcodes, db.product_variants, db.stock_movements];

  await db.transaction('rw', tables, async () => {
    const codes = [draft.barcode, ...extras.map((e) => e.barcode)].filter(Boolean);
    const repeated = codes.find((code, i) => codes.indexOf(code) !== i);
    if (repeated) throw new CodeTakenError('barcode', repeated, draft.name);
    for (const code of codes) {
      const owner = await VariantService.findCodeOwner('barcode', code, { productId: context.id });
      if (owner) throw new CodeTakenError('barcode', code, owner);
    }
    const skuOwner = await VariantService.findCodeOwner('sku', draft.sku, { productId: context.id });
    if (skuOwner) throw new CodeTakenError('sku', draft.sku, skuOwner);

    const saved = { ...draft, updated_at: now, _synced: false, _dirty: true };
    if (context.id) {
      if (!(await db.products.update(id, saved))) throw new Error('Product not found');
    } else {
      await db.products.add({ ...saved, id, workspace_id: context.workspaceId, location_id: context.locationId, stock_quantity: 0 });
    }

    const stored = await db.product_barcodes.where('product_id').equals(id).filter((b) => !b._deleted).toArray();
    for (const old of stored) {
      // The code is cleared so that a scan at the register no longer finds it
      if (!extras.some((e) => e.id === old.id)) await db.product_barcodes.update(old.id, { barcode: '', _deleted: true, _synced: false, _dirty: true });
    }
    for (const extra of extras) {
      const old = stored.find((b) => b.id === extra.id);
      if (!old) {
        await db.product_barcodes.add({ id: crypto.randomUUID(), product_id: id, barcode: extra.barcode, multiplier: extra.multiplier, created_at: now, _synced: false, _dirty: true });
      } else if (old.barcode !== extra.barcode || old.multiplier !== extra.multiplier) {
        await db.product_barcodes.update(old.id, { barcode: extra.barcode, multiplier: extra.multiplier, _synced: false, _dirty: true });
      }
    }

    if (!context.id && context.openingStock > 0) {
      await StockService.adjustStock({
        productId: id, quantityChange: context.openingStock, movement: 'restock', notes: context.openingNote,
        userId: context.userId, locationId: context.locationId,
      });
    }
  });
  return id;
}

/** Hides the product everywhere and frees its barcodes. Past sales keep pointing at it. */
export async function deleteProduct(id: string): Promise<void> {
  const gone = { _deleted: true, _synced: false, _dirty: true };
  await db.transaction('rw', db.products, db.product_barcodes, db.product_variants, async () => {
    await db.products.update(id, { ...gone, barcode: '', is_quick_key: false, updated_at: new Date().toISOString() });
    await db.product_barcodes.where('product_id').equals(id).modify({ ...gone, barcode: '' });
    await db.product_variants.where('product_id').equals(id).modify({ ...gone, barcode: '' });
  });
}

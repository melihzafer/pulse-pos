import { useLiveQuery } from 'dexie-react-hooks';
import { db, type CountLine } from '@pulse/core-logic';

export interface CodeMatch {
  productId: string;
  variantId?: string;
  /** Units one scan stands for: the pack size of a multi-pack barcode */
  units: number;
}

export interface CountCatalog {
  stock: Map<string, number>;
  barcode: Map<string, string>;
  codes: Map<string, CodeMatch[]>;
  names: Map<string, string>;
}

export const lineKey = (line: Pick<CountLine, 'product_id' | 'variant_id'>) => `${line.product_id}:${line.variant_id ?? ''}`;

/** What the shelves hold now and which codes belong to which line. */
export function useCountCatalog(): CountCatalog | undefined {
  return useLiveQuery(async () => {
    const [products, variants, barcodes] = await Promise.all([
      db.products.filter((p) => !p._deleted).toArray(),
      db.product_variants.filter((v) => !v._deleted && v.is_active).toArray(),
      db.product_barcodes.filter((b) => !b._deleted).toArray(),
    ]);
    const catalog: CountCatalog = { stock: new Map(), barcode: new Map(), codes: new Map(), names: new Map() };
    const add = (code: string | undefined, match: CodeMatch) => {
      if (!code) return;
      const key = code.toLowerCase();
      const list = catalog.codes.get(key) ?? [];
      if (!list.some((m) => m.productId === match.productId && m.variantId === match.variantId)) catalog.codes.set(key, [...list, match]);
    };
    const withVariants = new Set(variants.map((v) => v.product_id));
    for (const p of products) {
      catalog.names.set(p.id, p.name);
      if (withVariants.has(p.id)) continue;
      const key = lineKey({ product_id: p.id });
      catalog.stock.set(key, p.stock_quantity);
      if (p.barcode) catalog.barcode.set(key, p.barcode);
      add(p.barcode, { productId: p.id, units: 1 });
      add(p.sku, { productId: p.id, units: 1 });
    }
    for (const b of barcodes) {
      if (!withVariants.has(b.product_id) && catalog.names.has(b.product_id)) add(b.barcode, { productId: b.product_id, units: b.multiplier || 1 });
    }
    // The code of the product itself does not say which variant, so it lists all of them
    for (const v of variants) {
      const product = products.find((p) => p.id === v.product_id);
      for (const code of [product?.barcode, product?.sku]) add(code, { productId: v.product_id, variantId: v.id, units: 1 });
      // A pack barcode counts as the whole pack here too
      for (const b of barcodes.filter((x) => x.product_id === v.product_id)) add(b.barcode, { productId: v.product_id, variantId: v.id, units: b.multiplier || 1 });
    }
    for (const v of variants) {
      const key = lineKey({ product_id: v.product_id, variant_id: v.id });
      catalog.stock.set(key, v.stock_quantity);
      if (v.barcode) catalog.barcode.set(key, v.barcode);
      add(v.barcode, { productId: v.product_id, variantId: v.id, units: 1 });
      add(v.sku, { productId: v.product_id, variantId: v.id, units: 1 });
    }
    return catalog;
  }, []);
}

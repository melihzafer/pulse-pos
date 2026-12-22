import { db } from '../database/dexieDb';
import type { Product, ProductBarcode, ProductVariant } from '../types';
import { roundMoney } from '../utils/money';

/** One printable label: a product without variants, or one of its active variants. */
export interface LabelRow {
  id: string;
  product_id: string;
  variant_id?: string;
  name: string;
  barcode?: string;
  sku?: string;
  sale_price: number;
  stock_quantity: number;
  extra_barcodes: string[];
}

type ProductLike = Pick<Product, 'id' | 'name' | 'barcode' | 'sku' | 'sale_price' | 'stock_quantity'> & { _deleted?: boolean };
type VariantLike = Pick<ProductVariant, 'id' | 'product_id' | 'name' | 'barcode' | 'sku' | 'sale_price' | 'stock_quantity' | 'is_active'> & { _deleted?: boolean };
type BarcodeLike = Pick<ProductBarcode, 'product_id' | 'barcode'> & { _deleted?: boolean };

/**
 * Turns the catalogue into the rows a label printer can print. A product that has
 * active variants is printed per variant (each with its own price, stock and code),
 * a product without any stays as the single row it always was.
 */
export function buildLabelRows(
  products: readonly ProductLike[],
  variants: readonly VariantLike[],
  barcodes: readonly BarcodeLike[],
): LabelRow[] {
  const extrasByProduct = new Map<string, string[]>();
  for (const extra of barcodes) {
    if (extra._deleted || !extra.barcode) continue;
    const list = extrasByProduct.get(extra.product_id);
    if (list) list.push(extra.barcode);
    else extrasByProduct.set(extra.product_id, [extra.barcode]);
  }

  const variantsByProduct = new Map<string, VariantLike[]>();
  for (const variant of variants) {
    if (variant._deleted || !variant.is_active) continue;
    const list = variantsByProduct.get(variant.product_id);
    if (list) list.push(variant);
    else variantsByProduct.set(variant.product_id, [variant]);
  }

  const rows: LabelRow[] = [];
  const sorted = [...products].filter((p) => !p._deleted).sort((a, b) => a.name.localeCompare(b.name));
  for (const product of sorted) {
    const extra_barcodes = [...(extrasByProduct.get(product.id) ?? [])];
    const active = [...(variantsByProduct.get(product.id) ?? [])].sort((a, b) => a.name.localeCompare(b.name));
    if (active.length === 0) {
      rows.push({
        id: product.id,
        product_id: product.id,
        name: product.name,
        barcode: product.barcode,
        sku: product.sku,
        sale_price: roundMoney(product.sale_price),
        stock_quantity: product.stock_quantity ?? 0,
        extra_barcodes,
      });
      continue;
    }
    for (const variant of active) {
      rows.push({
        id: variant.id,
        product_id: product.id,
        variant_id: variant.id,
        name: `${product.name} (${variant.name})`,
        barcode: variant.barcode,
        sku: variant.sku,
        sale_price: roundMoney(variant.sale_price),
        stock_quantity: variant.stock_quantity ?? 0,
        extra_barcodes: [...extra_barcodes],
      });
    }
  }
  return rows;
}

/** The printable rows of one workspace, ready for the label screen. */
export async function getLabelRows(workspaceId: string): Promise<LabelRow[]> {
  const [products, variants, barcodes] = await Promise.all([
    db.products.where('workspace_id').equals(workspaceId).toArray(),
    db.product_variants.where('workspace_id').equals(workspaceId).filter((v) => !v._deleted && v.is_active).toArray(),
    db.product_barcodes.filter((b) => !b._deleted).toArray(),
  ]);
  return buildLabelRows(products, variants, barcodes);
}

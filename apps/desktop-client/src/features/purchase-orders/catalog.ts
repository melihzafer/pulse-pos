import { useLiveQuery } from 'dexie-react-hooks';
import { db, formatMoney } from '@pulse/core-logic';

/** Reads a unit cost with up to four decimals. More would be rounded away unseen, so it is refused. */
export function parseCost(text: string): number {
  const clean = text.trim().replace(/\s/g, '').replace(',', '.');
  return /^(\d+(\.\d{0,4})?|\.\d{1,4})$/.test(clean) ? Number(clean) : NaN;
}

/** A stored unit cost as it is put back into a field: two decimals, more only when it has them */
export const costText = (cost: number) => cost.toFixed(4).replace(/0{1,2}$/, '');

export const unitMoney = (cost: number) => formatMoney(cost, undefined, { maximumFractionDigits: 4 });

export interface CatalogProduct {
  id: string;
  name: string;
  barcode?: string;
  sku?: string;
  supplierSku?: string;
  /** For a product with variants: all of them together */
  stock: number;
  min: number;
  low: boolean;
  hasVariants: boolean;
  /** Barcodes and SKUs of the variants, so scanning one finds the product */
  variantCodes: string[];
  /** Best guess of what this supplier charges: their price, else the last order, else the product's cost */
  cost: number;
  /** Delivered by the chosen supplier */
  linked: boolean;
}

export interface Catalog {
  products: CatalogProduct[];
  /** Extra barcodes, such as a case that counts as six */
  codes: Map<string, { productId: string; multiplier: number }>;
}

export function useCatalog(workspaceId: string, supplierId?: string): Catalog | undefined {
  return useLiveQuery(async () => {
    const rows = await db.products.where('workspace_id').equals(workspaceId).filter((p) => !p._deleted).toArray();
    const links = supplierId
      ? await db.product_suppliers.where('supplier_id').equals(supplierId).filter((l) => !l._deleted).toArray()
      : [];
    const orders = supplierId
      ? await db.purchase_orders.where('supplier_id').equals(supplierId).filter((o) => !o._deleted && o.status !== 'cancelled').sortBy('order_date')
      : [];
    const lastCost = new Map<string, number>();
    for (const order of orders) {
      const items = await db.purchase_order_items.where('po_id').equals(order.id).filter((i) => !i._deleted).toArray();
      for (const item of items) if (item.unit_cost > 0) lastCost.set(item.product_id, item.unit_cost);
    }
    const linkOf = new Map(links.map((l) => [l.product_id, l]));
    const barcodes = await db.product_barcodes.filter((b) => !b._deleted).toArray();

    const variants = await db.product_variants.where('workspace_id').equals(workspaceId)
      .filter((v) => !v._deleted && v.is_active).toArray();

    return {
      products: rows
        .map((p): CatalogProduct => {
          const link = linkOf.get(p.id);
          const own = variants.filter((v) => v.product_id === p.id);
          const levels = own.length ? own : [p];
          return {
            id: p.id,
            name: p.name,
            barcode: p.barcode,
            sku: p.sku,
            supplierSku: link?.supplier_sku,
            stock: Math.round(levels.reduce((sum, v) => sum + v.stock_quantity, 0) * 1000) / 1000,
            min: levels.reduce((sum, v) => sum + (v.min_stock_level ?? 5), 0),
            low: levels.some((v) => v.stock_quantity <= (v.min_stock_level ?? 5)),
            hasVariants: own.length > 0,
            variantCodes: own.flatMap((v) => [v.barcode, v.sku].filter((c): c is string => Boolean(c))),
            cost: link && link.cost_price > 0 ? link.cost_price : lastCost.get(p.id) ?? p.cost_price ?? 0,
            linked: Boolean(link),
          };
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
      codes: new Map(barcodes.map((b) => [b.barcode, { productId: b.product_id, multiplier: b.multiplier || 1 }])),
    };
  }, [workspaceId, supplierId]);
}

/** The product a scanned or typed code stands for */
export function findByCode({ products, codes }: Catalog, code: string): { product: CatalogProduct; multiplier: number } | undefined {
  const wanted = code.trim().toLowerCase();
  if (!wanted) return undefined;
  const direct = products.find((p) => [p.barcode, p.sku, p.supplierSku, ...p.variantCodes].some((v) => v?.toLowerCase() === wanted));
  if (direct) return { product: direct, multiplier: 1 };
  const extra = codes.get(code.trim());
  const product = extra && products.find((p) => p.id === extra.productId);
  return product ? { product, multiplier: extra.multiplier } : undefined;
}

/** Weighed goods allow three decimals, typed with a point or a comma */
export function parseQuantity(text: string): number {
  const clean = text.trim().replace(',', '.');
  return /^(\d+(\.\d{0,3})?|\.\d{1,3})$/.test(clean) ? Number(clean) : NaN;
}

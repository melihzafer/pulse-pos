import { useEffect, useMemo, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db, isPromotionRunning, type Product, type ProductVariant, type Promotion } from '@pulse/core-logic';
import { locale } from '../../lib/format';

/** `category` is free text some imports and seeds write; it is not part of the schema */
export type RegisterProduct = Product & { category?: string };
export type VariantMap = ReadonlyMap<string, ProductVariant[]>;

export function useRegisterProducts(workspaceId: string) {
  const stored = useLiveQuery(
    () => db.products.where('workspace_id').equals(workspaceId).filter((p) => !p._deleted).sortBy('name'),
    [workspaceId]
  );
  const variants = useLiveQuery(
    () => db.product_variants.where('workspace_id').equals(workspaceId).filter((v) => v.is_active && !v._deleted).sortBy('name'),
    [workspaceId]
  );
  const byProduct = useMemo(() => {
    const map = new Map<string, ProductVariant[]>();
    for (const v of variants ?? []) map.set(v.product_id, [...(map.get(v.product_id) ?? []), v]);
    return map;
  }, [variants]);
  return { products: (stored ?? []) as RegisterProduct[], variants: byProduct as VariantMap, loading: stored === undefined || variants === undefined };
}

/** Promotions that run now. The minute tick opens and closes time windows such as happy hour. */
export function useRunningPromotions(): Promotion[] {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60_000);
    return () => clearInterval(timer);
  }, []);
  const all = useLiveQuery(() => db.promotions.filter((p) => !p._deleted).toArray(), []);
  return useMemo(
    () => (all ?? []).filter((p) => isPromotionRunning(p, now)).sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0)),
    [all, now]
  );
}

const fold = (text: string) => text.toLocaleLowerCase(locale());

/** Products whose name, SKU or barcode contains every typed word */
export function searchProducts(products: RegisterProduct[], variants: VariantMap, query: string): RegisterProduct[] {
  const words = fold(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return products;
  return products.filter((p) => {
    const text = fold([p.name, p.sku, p.barcode, ...(variants.get(p.id) ?? []).flatMap((v) => [v.name, v.sku, v.barcode])].filter(Boolean).join(' '));
    return words.every((word) => text.includes(word));
  });
}

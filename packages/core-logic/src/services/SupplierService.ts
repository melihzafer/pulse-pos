import { db, LocalProduct, LocalProductSupplier, LocalPurchaseOrder, LocalSupplier } from '../database/dexieDb';
import type { Supplier, ProductSupplier } from '../types';
import { roundMoney, sumMoney } from '../utils/money';
import { isOpenOrder, lineTotal, purchaseOrderState, roundUnitCost } from './PurchaseOrderService';
import { v4 as uuidv4 } from 'uuid';

type SupplierInput = Omit<Supplier, 'id' | 'workspace_id' | 'created_at'>;
type LinkInput = Omit<ProductSupplier, 'id' | 'product_id' | 'supplier_id'>;

const changed = () => ({ _dirty: true, _synced: false });

const ordersOf = async (supplierId: string) =>
  (await db.purchase_orders.where('supplier_id').equals(supplierId).toArray()).filter((po) => !po._deleted);

/**
 * Deactivating used to delete the row as well. A supplier that is marked deleted but has
 * orders is one of those (deleting is only allowed without orders), so it stays readable.
 */
async function isVisible(supplier: LocalSupplier): Promise<boolean> {
  return !supplier._deleted || (await ordersOf(supplier.id)).length > 0;
}

const asVisible = (supplier: LocalSupplier): LocalSupplier => (supplier._deleted ? { ...supplier, is_active: false } : supplier);

/** What an order that was received really cost: a closed short delivery counts only what came */
async function spentOn(po: LocalPurchaseOrder): Promise<number> {
  const items = (await db.purchase_order_items.where('po_id').equals(po.id).toArray()).filter((i) => !i._deleted);
  if (items.every((i) => i.quantity_received >= i.quantity_ordered)) return po.total || 0;
  const goods = sumMoney(items.map((i) => lineTotal(i.quantity_received, i.unit_cost)));
  const share = po.subtotal > 0 ? goods / po.subtotal : 0;
  return sumMoney([goods, roundMoney((po.tax || 0) * share), po.shipping || 0]);
}

/** A product has one preferred supplier */
async function clearPreferred(productId: string, keepId: string) {
  await db.product_suppliers.where('product_id').equals(productId)
    .filter((l) => l.id !== keepId && Boolean(l.is_preferred))
    .modify({ is_preferred: false, ...changed() });
}

export class SupplierService {
  /**
   * Create a new supplier
   */
  static async createSupplier(workspaceId: string, data: SupplierInput): Promise<LocalSupplier> {
    const now = new Date().toISOString();
    const supplier: LocalSupplier = {
      id: uuidv4(),
      workspace_id: workspaceId,
      name: data.name,
      contact_person: data.contact_person,
      email: data.email,
      phone: data.phone,
      address: data.address,
      payment_terms: data.payment_terms,
      lead_time_days: data.lead_time_days,
      is_active: data.is_active ?? true,
      notes: data.notes,
      created_at: now,
      updated_at: now,
      ...changed(),
    };
    await db.suppliers.add(supplier);
    return supplier;
  }

  /**
   * Update an existing supplier
   */
  static async updateSupplier(supplierId: string, updates: Partial<SupplierInput>): Promise<void> {
    await db.suppliers.update(supplierId, { ...updates, updated_at: new Date().toISOString(), ...changed() });
  }

  /**
   * Stop using a supplier. Only a flag: orders keep their supplier, and it can be turned back on.
   */
  static async deactivateSupplier(supplierId: string): Promise<void> {
    await this.updateSupplier(supplierId, { is_active: false });
  }

  static async reactivateSupplier(supplierId: string): Promise<void> {
    await db.suppliers.update(supplierId, { is_active: true, _deleted: false, updated_at: new Date().toISOString(), ...changed() });
  }

  /** How much history a supplier has. Only a supplier with none may be deleted. */
  static async getSupplierUsage(supplierId: string): Promise<{ orders: number; products: number; batches: number }> {
    const [orders, products, batches] = await Promise.all([
      ordersOf(supplierId),
      this.getProductsForSupplier(supplierId),
      db.product_batches.filter((b) => b.supplier_id === supplierId).count(),
    ]);
    return { orders: orders.length, products: products.length, batches };
  }

  static async deleteSupplier(supplierId: string): Promise<void> {
    await db.transaction('rw', [db.suppliers, db.purchase_orders, db.product_suppliers, db.products, db.product_batches], async () => {
      const usage = await this.getSupplierUsage(supplierId);
      if (usage.orders + usage.products + usage.batches > 0) throw new Error('SUPPLIER_IN_USE');
      await db.suppliers.update(supplierId, { _deleted: true, ...changed() });
    });
  }

  /**
   * Get all suppliers for a workspace
   */
  static async getSuppliers(workspaceId: string, options?: { activeOnly?: boolean }): Promise<LocalSupplier[]> {
    const rows = await db.suppliers.where('workspace_id').equals(workspaceId).toArray();
    const visible: LocalSupplier[] = [];
    for (const row of rows) {
      if (await isVisible(row)) visible.push(asVisible(row));
    }
    return options?.activeOnly ? visible.filter((s) => s.is_active) : visible;
  }

  /**
   * Get a single supplier by ID
   */
  static async getSupplierById(supplierId: string): Promise<LocalSupplier | undefined> {
    const supplier = await db.suppliers.get(supplierId);
    return supplier && (await isVisible(supplier)) ? asVisible(supplier) : undefined;
  }

  /**
   * Search active suppliers by name, contact or email
   */
  static async searchSuppliers(workspaceId: string, searchTerm: string): Promise<LocalSupplier[]> {
    const suppliers = await this.getSuppliers(workspaceId, { activeOnly: true });
    const term = searchTerm.toLowerCase();
    return suppliers.filter((s) => [s.name, s.contact_person, s.email].some((v) => v?.toLowerCase().includes(term)));
  }

  /**
   * Link a product to a supplier. A product already linked gets the new price and code.
   */
  static async linkProductToSupplier(productId: string, supplierId: string, data: LinkInput): Promise<LocalProductSupplier> {
    return db.transaction('rw', db.product_suppliers, async () => {
      const existing = await db.product_suppliers.where('product_id').equals(productId)
        .filter((l) => l.supplier_id === supplierId && !l._deleted).first();
      const link: LocalProductSupplier = {
        id: existing?.id ?? uuidv4(),
        product_id: productId,
        supplier_id: supplierId,
        supplier_sku: data.supplier_sku,
        cost_price: roundUnitCost(data.cost_price),
        is_preferred: data.is_preferred ?? false,
        min_order_quantity: data.min_order_quantity ?? 1,
        created_at: existing?.created_at ?? new Date().toISOString(),
        ...changed(),
      };
      await db.product_suppliers.put(link);
      if (link.is_preferred) await clearPreferred(productId, link.id);
      return link;
    });
  }

  /**
   * Update product-supplier relationship
   */
  static async updateProductSupplier(productSupplierId: string, updates: Partial<LinkInput>): Promise<void> {
    await db.transaction('rw', db.product_suppliers, async () => {
      const link = await db.product_suppliers.get(productSupplierId);
      if (!link) throw new Error('LINK_NOT_FOUND');
      await db.product_suppliers.update(productSupplierId, { ...updates, ...changed() });
      if (updates.is_preferred) await clearPreferred(link.product_id, link.id);
    });
  }

  /**
   * Unlink a product from a supplier
   */
  static async unlinkProductFromSupplier(productSupplierId: string): Promise<void> {
    await db.product_suppliers.update(productSupplierId, { _deleted: true, ...changed() });
  }

  /**
   * Get all suppliers for a product
   */
  static async getSuppliersForProduct(productId: string): Promise<Array<{ supplier: LocalSupplier; supplierProduct: LocalProductSupplier }>> {
    const links = (await db.product_suppliers.where('product_id').equals(productId).toArray()).filter((l) => !l._deleted);
    const results: Array<{ supplier: LocalSupplier; supplierProduct: LocalProductSupplier }> = [];
    for (const link of links) {
      const supplier = await this.getSupplierById(link.supplier_id);
      if (supplier) results.push({ supplier, supplierProduct: link });
    }
    return results;
  }

  /**
   * Get the preferred supplier for a product, among the ones still in use
   */
  static async getPreferredSupplier(productId: string): Promise<{ supplier: LocalSupplier; supplierProduct: LocalProductSupplier } | null> {
    const suppliers = (await this.getSuppliersForProduct(productId)).filter((s) => s.supplier.is_active);
    return suppliers.find((s) => s.supplierProduct.is_preferred) ?? suppliers[0] ?? null;
  }

  /**
   * Get all products for a supplier
   */
  static async getProductsForSupplier(supplierId: string): Promise<Array<{ product: LocalProduct; supplierProduct: LocalProductSupplier }>> {
    const links = (await db.product_suppliers.where('supplier_id').equals(supplierId).toArray()).filter((l) => !l._deleted);
    const products = await db.products.bulkGet(links.map((l) => l.product_id));
    return links.flatMap((link, index) => {
      const product = products[index];
      return product && !product._deleted ? [{ product, supplierProduct: link }] : [];
    });
  }

  /**
   * Figures for the supplier list. Spend counts received orders only.
   */
  static async getSupplierStats(supplierId: string): Promise<{
    totalProducts: number;
    totalPurchaseOrders: number;
    openOrders: number;
    totalSpend: number;
  }> {
    const [products, orders] = await Promise.all([this.getProductsForSupplier(supplierId), ordersOf(supplierId)]);
    const received = orders.filter((po) => purchaseOrderState(po.status) === 'received');
    return {
      totalProducts: products.length,
      totalPurchaseOrders: orders.length,
      openOrders: orders.filter((po) => isOpenOrder(po.status)).length,
      totalSpend: sumMoney(await Promise.all(received.map(spentOn))),
    };
  }
}

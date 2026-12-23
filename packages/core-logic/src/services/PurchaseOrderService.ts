import { db, LocalProduct, LocalPurchaseOrder, LocalPurchaseOrderItem, LocalSupplier, LocalProductSupplier } from '../database/dexieDb';
import type { PurchaseOrderStatus } from '../types';
import { roundMoney, sumMoney } from '../utils/money';
import { BatchService } from './BatchService';
import { LocationService } from './LocationService';
import type { StockMovementRecord } from './StockService';
import { v4 as uuidv4 } from 'uuid';

export type PurchaseOrderState = PurchaseOrderStatus | 'unknown';

/** Older rows use other words for two of the states */
const STATES: Record<string, PurchaseOrderStatus> = {
  draft: 'draft', sent: 'sent', ordered: 'sent', confirmed: 'confirmed', partial: 'confirmed', received: 'received', cancelled: 'cancelled',
};

export const purchaseOrderState = (status: string): PurchaseOrderState => STATES[status] ?? 'unknown';

/** Placed with the supplier and still waiting for goods */
export const isOpenOrder = (status: string) => {
  const state = purchaseOrderState(status);
  return state === 'sent' || state === 'confirmed';
};

/** Weighed goods are counted in grams */
const roundQuantity = (quantity: number) => Math.round(quantity * 1000) / 1000;

export const orderProgress = (items: Array<{ quantity_ordered: number; quantity_received: number }>) => ({
  ordered: roundQuantity(items.reduce((sum, i) => sum + i.quantity_ordered, 0)),
  received: roundQuantity(items.reduce((sum, i) => sum + i.quantity_received, 0)),
  open: roundQuantity(items.reduce((sum, i) => sum + Math.max(0, i.quantity_ordered - i.quantity_received), 0)),
});

/** Suppliers quote small items below a cent (0.125 each), so unit costs keep four decimals */
export const roundUnitCost = (cost: number) => Math.round((cost + Number.EPSILON) * 10000) / 10000;

export const lineTotal = (quantity: number, unitCost: number) => roundMoney(quantity * roundUnitCost(unitCost));

/** Unit costs are without VAT; VAT and shipping are what the supplier's offer says */
export const orderTotals = (lines: Array<{ quantityOrdered: number; unitCost: number }>, tax = 0, shipping = 0) => {
  const subtotal = sumMoney(lines.map((l) => lineTotal(l.quantityOrdered, l.unitCost)));
  return { subtotal, tax: roundMoney(tax), shipping: roundMoney(shipping), total: sumMoney([subtotal, tax, shipping]) };
};

/** Delivery notes are kept under the order note, so the printed order can leave them out */
const RECEIVING_MARK = '--- received ---';

export const splitOrderNotes = (notes: string | undefined) => {
  const [order, received = ''] = (notes ?? '').split(RECEIVING_MARK);
  return { order: order.trim(), received: received.split('\n').map((line) => line.trim()).filter(Boolean) };
};

const joinOrderNotes = (order: string, received: string[]) =>
  [order, ...(received.length ? [RECEIVING_MARK, ...received] : [])].filter(Boolean).join('\n') || undefined;

export interface PurchaseOrderInput {
  supplierId: string;
  expectedDeliveryDate?: string;
  notes?: string;
  tax?: number;
  shipping?: number;
  items: Array<{ productId: string; quantityOrdered: number; unitCost: number }>;
}

export interface ReceivedLine {
  itemId: string;
  quantityReceived: number;
  /** Required when the product has variants: their stock is what gets sold */
  variantId?: string;
  batchNumber?: string;
  expiryDate?: string;
}

export interface ReceiveOptions {
  note?: string;
  /** Takes the order's unit cost over as the product's cost price. Free goods never do. */
  updateCost?: boolean;
  userId?: string;
  locationId?: string;
}

export interface LowStockSuggestion {
  product: LocalProduct;
  preferredSupplier: LocalSupplier | null;
  link: LocalProductSupplier | null;
  /** Ordered from any supplier and not here yet */
  onOrder: number;
  suggestedQuantity: number;
}

const changed = () => ({ _dirty: true, _synced: false });

const activeVariants = async (productId: string) =>
  (await db.product_variants.where('product_id').equals(productId).toArray()).filter((v) => !v._deleted && v.is_active);

function assertInput(data: PurchaseOrderInput) {
  if (!data.supplierId) throw new Error('NO_SUPPLIER');
  if (data.items.length === 0) throw new Error('NO_LINES');
  if (data.items.some((i) => !(i.quantityOrdered > 0))) throw new Error('BAD_QUANTITY');
  if (data.items.some((i) => !(i.unitCost >= 0)) || !((data.tax ?? 0) >= 0) || !((data.shipping ?? 0) >= 0)) throw new Error('BAD_COST');
}

const activeItems = async (poId: string) =>
  (await db.purchase_order_items.where('po_id').equals(poId).toArray()).filter((item) => !item._deleted);

async function addItems(poId: string, lines: PurchaseOrderInput['items']): Promise<LocalPurchaseOrderItem[]> {
  const items: LocalPurchaseOrderItem[] = [];
  for (const line of lines) {
    const product = await db.products.get(line.productId);
    if (!product) throw new Error('PRODUCT_NOT_FOUND');
    const item: LocalPurchaseOrderItem = {
      id: uuidv4(),
      po_id: poId,
      product_id: line.productId,
      product_name: product.name,
      quantity_ordered: roundQuantity(line.quantityOrdered),
      quantity_received: 0,
      unit_cost: roundUnitCost(line.unitCost),
      total_cost: lineTotal(roundQuantity(line.quantityOrdered), line.unitCost),
      ...changed(),
      _deleted: false,
    };
    await db.purchase_order_items.add(item);
    items.push(item);
  }
  return items;
}

/** Which steps a person may take from where. Receiving has its own method. */
const NEXT: Record<PurchaseOrderState, PurchaseOrderStatus[]> = {
  draft: ['sent', 'cancelled'],
  sent: ['confirmed', 'received', 'cancelled'],
  confirmed: ['received', 'cancelled'],
  received: [],
  cancelled: [],
  unknown: ['cancelled'],
};

async function getOrder(poId: string): Promise<LocalPurchaseOrder> {
  const po = await db.purchase_orders.get(poId);
  if (!po || po._deleted) throw new Error('ORDER_NOT_FOUND');
  return po;
}

export class PurchaseOrderService {
  /**
   * Generate next PO number (PO-001, PO-002, etc.). Deleted orders keep their number.
   */
  static async generatePONumber(workspaceId: string): Promise<string> {
    const existing = await db.purchase_orders.where('workspace_id').equals(workspaceId).toArray();
    const max = existing.reduce((highest, po) => {
      const number = /^PO-(\d+)$/.exec(po.po_number ?? '');
      return number ? Math.max(highest, Number(number[1])) : highest;
    }, 0);
    return `PO-${String(max + 1).padStart(3, '0')}`;
  }

  /**
   * Create a new purchase order, as a draft or already placed
   */
  static async createPurchaseOrder(
    workspaceId: string,
    data: PurchaseOrderInput & { status?: 'draft' | 'sent'; createdBy?: string }
  ): Promise<{ po: LocalPurchaseOrder; items: LocalPurchaseOrderItem[] }> {
    assertInput(data);
    return db.transaction('rw', [db.purchase_orders, db.purchase_order_items, db.products], async () => {
      const now = new Date().toISOString();
      const po: LocalPurchaseOrder = {
        id: uuidv4(),
        workspace_id: workspaceId,
        po_number: await this.generatePONumber(workspaceId),
        supplier_id: data.supplierId,
        status: data.status ?? 'draft',
        order_date: now,
        expected_delivery_date: data.expectedDeliveryDate,
        ...orderTotals(data.items, data.tax, data.shipping),
        notes: data.notes?.trim() || undefined,
        created_by: data.createdBy,
        created_at: now,
        updated_at: now,
        ...changed(),
      };
      await db.purchase_orders.add(po);
      return { po, items: await addItems(po.id, data.items) };
    });
  }

  /**
   * Replace the contents of a draft. Placing it at the same time is part of the same write.
   */
  static async updateDraft(poId: string, data: PurchaseOrderInput & { status?: 'draft' | 'sent' }): Promise<LocalPurchaseOrder> {
    assertInput(data);
    return db.transaction('rw', [db.purchase_orders, db.purchase_order_items, db.products], async () => {
      const po = await getOrder(poId);
      if (purchaseOrderState(po.status) !== 'draft') throw new Error('NOT_DRAFT');
      const now = new Date().toISOString();
      for (const item of await activeItems(poId)) {
        await db.purchase_order_items.update(item.id, { _deleted: true, ...changed() });
      }
      await addItems(poId, data.items);
      const updates = {
        supplier_id: data.supplierId,
        status: data.status ?? 'draft',
        // The order date is the day it went to the supplier
        order_date: data.status === 'sent' ? now : po.order_date,
        expected_delivery_date: data.expectedDeliveryDate,
        ...orderTotals(data.items, data.tax, data.shipping),
        notes: data.notes?.trim() || undefined,
        updated_at: now,
        ...changed(),
      };
      await db.purchase_orders.update(poId, updates);
      return { ...po, ...updates };
    });
  }

  /**
   * Move an order one step on. Throws BAD_TRANSITION for a step that makes no sense, and
   * for one the goods contradict: nothing received yet cannot be called received, and
   * goods that arrived cannot be cancelled.
   */
  static async updatePOStatus(poId: string, status: PurchaseOrderStatus, actualDeliveryDate?: string): Promise<void> {
    await db.transaction('rw', [db.purchase_orders, db.purchase_order_items], async () => {
      const po = await getOrder(poId);
      const from = purchaseOrderState(po.status);
      if (!NEXT[from].includes(status)) throw new Error('BAD_TRANSITION');
      const received = roundQuantity((await activeItems(poId)).reduce((sum, item) => sum + item.quantity_received, 0));
      if (status === 'received' && !(received > 0)) throw new Error('BAD_TRANSITION');
      if (status === 'cancelled' && received > 0) throw new Error('BAD_TRANSITION');
      const now = new Date().toISOString();
      await db.purchase_orders.update(poId, {
        status,
        ...(from === 'draft' && status === 'sent' ? { order_date: now } : {}),
        ...(actualDeliveryDate ? { actual_delivery_date: actualDeliveryDate } : {}),
        updated_at: now,
        ...changed(),
      });
    });
  }

  /** Ends a partly delivered order: what is still open is no longer expected. */
  static async closePurchaseOrder(poId: string): Promise<void> {
    await db.transaction('rw', [db.purchase_orders, db.purchase_order_items], async () => {
      if (orderProgress(await activeItems(poId)).received <= 0) throw new Error('NOTHING_RECEIVED');
      await this.updatePOStatus(poId, 'received', new Date().toISOString());
    });
  }

  /**
   * Receive items from a purchase order (full or partial). Stock, movements, batches,
   * cost prices and the order itself are written together or not at all.
   */
  static async receiveItems(poId: string, lines: ReceivedLine[], options: ReceiveOptions = {}): Promise<void> {
    const { updateCost = true } = options;
    const tables = [
      db.purchase_orders, db.purchase_order_items, db.products, db.product_suppliers,
      db.stock_movements, db.product_batches, db.batch_transactions, db.locations, db.product_variants,
    ];
    await db.transaction('rw', tables, async () => {
      const po = await getOrder(poId);
      if (!isOpenOrder(po.status)) throw new Error('ORDER_NOT_OPEN');
      const received = lines.filter((line) => line.quantityReceived !== 0);
      if (received.length === 0) throw new Error('NO_LINES');

      const now = new Date().toISOString();
      const fallbackLocation = options.locationId ?? (await LocationService.getOrCreateDefaultLocation(po.workspace_id)).id;

      for (const line of received) {
        const item = await db.purchase_order_items.get(line.itemId);
        if (!item || item._deleted || item.po_id !== poId) throw new Error('ITEM_NOT_FOUND');
        const quantity = roundQuantity(line.quantityReceived);
        if (!(quantity > 0)) throw new Error('BAD_QUANTITY');
        if (quantity > roundQuantity(item.quantity_ordered - item.quantity_received)) throw new Error('OVER_RECEIVE');

        await db.purchase_order_items.update(item.id, {
          quantity_received: roundQuantity(item.quantity_received + quantity),
          ...changed(),
        });

        const product = await db.products.get(item.product_id);
        // Deleted since it was ordered: the goods are recorded on the order, nothing is booked
        if (!product || product._deleted) continue;
        const variants = await activeVariants(product.id);
        const variant = variants.find((v) => v.id === line.variantId);
        if (variants.length > 0 && !variant) throw new Error('VARIANT_REQUIRED');

        const cost = updateCost && item.unit_cost > 0 ? roundUnitCost(item.unit_cost) : undefined;
        const level = {
          stock_quantity: roundQuantity(((variant ?? product).stock_quantity ?? 0) + quantity),
          ...(cost === undefined ? {} : { cost_price: cost }),
          updated_at: now,
          ...changed(),
        };
        if (variant) await db.product_variants.update(variant.id, level);
        else await db.products.update(product.id, level);
        if (cost !== undefined) {
          await db.product_suppliers.where('product_id').equals(product.id)
            .filter((link) => !link._deleted && link.supplier_id === po.supplier_id)
            .modify({ cost_price: cost, ...changed() });
        }

        const locationId = product.location_id ?? fallbackLocation;
        // Sales never take variant stock from a batch, so none is made for it
        const batchNumber = variant ? undefined : line.batchNumber?.trim() || undefined;
        const expiryDate = variant ? undefined : line.expiryDate;
        const movement: StockMovementRecord = {
          id: uuidv4(),
          workspace_id: po.workspace_id,
          location_id: locationId,
          product_id: product.id,
          variant_id: variant?.id,
          quantity_change: quantity,
          reason: 'restock',
          reference_id: poId,
          batch_number: batchNumber,
          expiration_date: expiryDate,
          user_id: options.userId,
          created_at: now,
          synced_at: '',
          _synced: false,
        };
        await db.stock_movements.add(movement);

        // The batch only records where this stock came from; the level was raised above
        if (batchNumber || expiryDate) {
          await BatchService.addBatch({
            workspaceId: po.workspace_id,
            productId: product.id,
            locationId,
            batchNumber,
            quantity,
            cost: item.unit_cost,
            expiryDate,
            supplierId: po.supplier_id,
            notes: po.po_number,
            userId: options.userId,
          });
        }
      }

      const complete = (await activeItems(poId)).every((item) => item.quantity_received >= item.quantity_ordered);
      const note = options.note?.trim().replace(/\s*\n\s*/g, ' ');
      const notes = splitOrderNotes(po.notes);
      await db.purchase_orders.update(poId, {
        status: complete ? 'received' : 'confirmed',
        ...(complete ? { actual_delivery_date: now } : {}),
        ...(note ? { notes: joinOrderNotes(notes.order, [...notes.received, note]) } : {}),
        updated_at: now,
        ...changed(),
      });
    });
  }

  /**
   * Get all purchase orders for a workspace, newest first
   */
  static async getPurchaseOrders(
    workspaceId: string,
    filters?: { status?: PurchaseOrderStatus; supplierId?: string }
  ): Promise<LocalPurchaseOrder[]> {
    const all = await db.purchase_orders.where('workspace_id').equals(workspaceId).toArray();
    return all
      .filter((po) => !po._deleted)
      .filter((po) => !filters?.status || purchaseOrderState(po.status) === filters.status)
      .filter((po) => !filters?.supplierId || po.supplier_id === filters.supplierId)
      .sort((a, b) => new Date(b.order_date).getTime() - new Date(a.order_date).getTime());
  }

  /**
   * Get a single purchase order with its items
   */
  static async getPurchaseOrderById(poId: string): Promise<{
    po: LocalPurchaseOrder;
    items: LocalPurchaseOrderItem[];
    supplier: LocalSupplier | undefined;
  } | null> {
    const po = await db.purchase_orders.get(poId);
    if (!po || po._deleted) return null;
    return { po, items: await activeItems(poId), supplier: await db.suppliers.get(po.supplier_id) };
  }

  /**
   * Get items with product details for a PO. A line stays even if its product is gone.
   */
  static async getPOItemsWithProducts(poId: string): Promise<Array<{ item: LocalPurchaseOrderItem; product: LocalProduct | undefined }>> {
    const items = await activeItems(poId);
    const products = await db.products.bulkGet(items.map((item) => item.product_id));
    return items.map((item, index) => ({ item, product: products[index]?._deleted ? undefined : products[index] }));
  }

  /**
   * Cancel a purchase order. Once goods arrived it can only be closed.
   */
  static async cancelPurchaseOrder(poId: string): Promise<void> {
    await db.transaction('rw', [db.purchase_orders, db.purchase_order_items], async () => {
      if (orderProgress(await activeItems(poId)).received > 0) throw new Error('BAD_TRANSITION');
      await this.updatePOStatus(poId, 'cancelled');
    });
  }

  /**
   * Delete a draft (soft delete)
   */
  static async deletePurchaseOrder(poId: string): Promise<void> {
    await db.transaction('rw', [db.purchase_orders, db.purchase_order_items], async () => {
      const po = await getOrder(poId);
      if (purchaseOrderState(po.status) !== 'draft') throw new Error('NOT_DRAFT');
      await db.purchase_orders.update(poId, { _deleted: true, ...changed() });
      for (const item of await activeItems(poId)) {
        await db.purchase_order_items.update(item.id, { _deleted: true, ...changed() });
      }
    });
  }

  /**
   * Low stock products with how much to reorder: up to twice the minimum, less what is
   * already on the way. With a supplier, only the products that supplier delivers.
   */
  static async getLowStockProducts(workspaceId: string, supplierId?: string): Promise<LowStockSuggestion[]> {
    const products = await db.products.where('workspace_id').equals(workspaceId).toArray();
    // With variants the parent's own count means nothing: each variant has its stock and minimum
    const variants = await db.product_variants.where('workspace_id').equals(workspaceId)
      .filter((v) => !v._deleted && v.is_active).toArray();
    const low = products.filter((p) => !p._deleted).flatMap((product) => {
      const own = variants.filter((v) => v.product_id === product.id);
      const short = (own.length ? own : [product])
        .map((level) => ({ stock: level.stock_quantity, min: level.min_stock_level ?? 5 }))
        .filter((level) => level.stock <= level.min);
      return short.length ? [{ product, wanted: short.reduce((sum, l) => sum + Math.max(0, l.min * 2 - l.stock), 0) }] : [];
    });
    const onOrder = new Map<string, number>();
    for (const { item, quantityPending } of await this.getBackorders(workspaceId)) {
      onOrder.set(item.product_id, (onOrder.get(item.product_id) ?? 0) + quantityPending);
    }

    const results: LowStockSuggestion[] = [];
    for (const { product, wanted } of low) {
      const links = (await db.product_suppliers.where('product_id').equals(product.id).toArray()).filter((l) => !l._deleted);
      const link = (supplierId ? links.find((l) => l.supplier_id === supplierId) : links.find((l) => l.is_preferred) ?? links[0]) ?? null;
      if (supplierId && !link) continue;
      const pending = onOrder.get(product.id) ?? 0;
      const missing = roundQuantity(wanted - pending);
      results.push({
        product,
        link,
        preferredSupplier: link ? (await db.suppliers.get(link.supplier_id)) ?? null : null,
        onOrder: pending,
        suggestedQuantity: missing > 0 ? Math.max(Math.ceil(missing), link?.min_order_quantity ?? 1) : 0,
      });
    }
    return results.sort((a, b) => a.product.name.localeCompare(b.product.name));
  }

  /**
   * Get backorder items (ordered but not fully received)
   */
  static async getBackorders(workspaceId: string): Promise<
    Array<{ po: LocalPurchaseOrder; item: LocalPurchaseOrderItem; product: LocalProduct | undefined; quantityPending: number }>
  > {
    const orders = await db.purchase_orders.where('workspace_id').equals(workspaceId).toArray();
    const backorders: Array<{ po: LocalPurchaseOrder; item: LocalPurchaseOrderItem; product: LocalProduct | undefined; quantityPending: number }> = [];
    for (const po of orders.filter((o) => !o._deleted && isOpenOrder(o.status))) {
      for (const item of await activeItems(po.id)) {
        const quantityPending = roundQuantity(item.quantity_ordered - item.quantity_received);
        if (quantityPending > 0) backorders.push({ po, item, product: await db.products.get(item.product_id), quantityPending });
      }
    }
    return backorders;
  }
}

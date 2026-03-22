import { db, LocalReturn, LocalReturnItem } from '../database/dexieDb';
import type { Return, ReturnItem, ReturnStatus, ReturnReason } from '../types';
import { TaxService } from './TaxService';

export const ReturnService = {
  /**
   * Generate a unique return number
   */
  generateReturnNumber(): string {
    const random4 = Math.floor(1000 + Math.random() * 9000);
    return `RET-${Date.now()}-${random4}`;
  },

  /**
   * Create a return record with its items
   */
  async createReturn(data: {
    workspaceId: string;
    locationId?: string;
    originalSaleId: string;
    userId: string;
    reason: string;
    notes?: string;
    items: Array<{
      originalSaleItemId: string;
      productId: string;
      productName: string;
      quantityReturned: number;
      unitPrice: number;
      restock?: boolean;
      condition?: string;
    }>;
    refundMethod: string;
  }): Promise<Return> {
    const now = new Date().toISOString();
    const returnNumber = this.generateReturnNumber();
    const returnId = crypto.randomUUID();

    let subtotal = 0;
    let totalTax = 0;
    const returnItems: LocalReturnItem[] = [];

    for (const item of data.items) {
      const itemSubtotal = item.quantityReturned * item.unitPrice;
      subtotal += itemSubtotal;

      // Calculate tax for this item
      let itemTax = 0;
      const taxRule = await TaxService.getTaxRuleForProduct(
        data.workspaceId,
        item.productId
      );
      if (taxRule) {
        itemTax = TaxService.calculateTax(itemSubtotal, taxRule);
      } else {
        // Fallback: 20% exclusive
        itemTax = itemSubtotal * 0.2;
      }
      totalTax += itemTax;

      const returnItem: LocalReturnItem = {
        id: crypto.randomUUID(),
        return_id: returnId,
        original_sale_item_id: item.originalSaleItemId,
        product_id: item.productId,
        product_name: item.productName,
        quantity_returned: item.quantityReturned,
        unit_price: item.unitPrice,
        tax_amount: Math.round(itemTax * 100) / 100,
        subtotal: itemSubtotal,
        restock: item.restock ?? true,
        condition: (item.condition as 'resellable' | 'damaged' | 'defective') || 'resellable',
        _synced: false,
        _dirty: true,
      };

      returnItems.push(returnItem);

      // Restock inventory if requested
      if (returnItem.restock) {
        const product = await db.products.get(item.productId);
        if (product) {
          await db.products.update(item.productId, {
            stock_quantity: product.stock_quantity + item.quantityReturned,
            _dirty: true,
            _synced: false,
          });
        }
      }
    }

    const totalRefund = Math.round((subtotal + totalTax) * 100) / 100;

    const returnRecord: LocalReturn = {
      id: returnId,
      workspace_id: data.workspaceId,
      location_id: data.locationId,
      original_sale_id: data.originalSaleId,
      user_id: data.userId,
      return_number: returnNumber,
      status: 'pending',
      reason: data.reason as ReturnReason,
      notes: data.notes,
      subtotal: Math.round(subtotal * 100) / 100,
      tax_amount: Math.round(totalTax * 100) / 100,
      total_refund: totalRefund,
      refund_method: data.refundMethod as 'cash' | 'card' | 'store_credit' | 'original_method',
      created_at: now,
      _synced: false,
      _dirty: true,
    };

    await db.returns.add(returnRecord);

    for (const item of returnItems) {
      await db.return_items.add(item);
    }

    return returnRecord;
  },

  /**
   * Approve a return
   */
  async approveReturn(returnId: string, approvedBy: string): Promise<void> {
    const returnRecord = await db.returns.get(returnId);
    if (!returnRecord) throw new Error('Return not found');

    await db.returns.update(returnId, {
      status: 'approved' as ReturnStatus,
      approved_by: approvedBy,
      _dirty: true,
      _synced: false,
    });
  },

  /**
   * Complete a return
   */
  async completeReturn(returnId: string): Promise<void> {
    const returnRecord = await db.returns.get(returnId);
    if (!returnRecord) throw new Error('Return not found');

    await db.returns.update(returnId, {
      status: 'completed' as ReturnStatus,
      completed_at: new Date().toISOString(),
      _dirty: true,
      _synced: false,
    });
  },

  /**
   * Reject a return and reverse restocked inventory
   */
  async rejectReturn(returnId: string): Promise<void> {
    const returnRecord = await db.returns.get(returnId);
    if (!returnRecord) throw new Error('Return not found');

    // Reverse restocked items
    const items = await db.return_items
      .where('return_id')
      .equals(returnId)
      .toArray();

    for (const item of items) {
      if (item.restock) {
        const product = await db.products.get(item.product_id);
        if (product) {
          await db.products.update(item.product_id, {
            stock_quantity: product.stock_quantity - item.quantity_returned,
            _dirty: true,
            _synced: false,
          });
        }
      }
    }

    await db.returns.update(returnId, {
      status: 'rejected' as ReturnStatus,
      _dirty: true,
      _synced: false,
    });
  },

  /**
   * Get a return record by ID
   */
  async getReturn(id: string): Promise<Return | undefined> {
    return await db.returns.get(id);
  },

  /**
   * Get all return items for a return
   */
  async getReturnItems(returnId: string): Promise<ReturnItem[]> {
    return await db.return_items
      .where('return_id')
      .equals(returnId)
      .toArray();
  },

  /**
   * Get all returns for a workspace ordered by created_at desc
   */
  async getReturnsByWorkspace(workspaceId: string): Promise<Return[]> {
    const returns = await db.returns
      .where('workspace_id')
      .equals(workspaceId)
      .filter(r => !r._deleted)
      .toArray();

    returns.sort((a, b) => {
      const dateA = new Date(a.created_at || '').getTime();
      const dateB = new Date(b.created_at || '').getTime();
      return dateB - dateA;
    });

    return returns;
  },

  /**
   * Get all returns for a given original sale
   */
  async getReturnBySale(saleId: string): Promise<Return[]> {
    return await db.returns
      .where('original_sale_id')
      .equals(saleId)
      .toArray();
  },
};

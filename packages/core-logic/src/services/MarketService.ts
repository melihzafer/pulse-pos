import { db } from '../database/dexieDb';
import { parseScaleBarcode } from '../utils/scaleParser';
import type { Product, CartItem, Promotion, ProductVariant } from '../types';
import { isPromotionRunning, priceCart } from './pricing';

export interface ScannedItemResult {
  product: Product;
  quantity: number;
  priceOverride?: number;
  isScaleItem?: boolean;
  /** The scanned code belongs to a variant */
  variant?: ProductVariant;
}

export class MarketService {
  
  /**
   * Finds a product by barcode, handling:
   * 1. Direct barcode match
   * 2. Multi-unit barcode match (returns parent product with multiplier)
   * 3. Scale barcode parsing (Price/Weight embedded)
   */
  async findProduct(barcode: string): Promise<ScannedItemResult | null> {
    // 1. Direct match
    const product = await db.products.where('barcode').equals(barcode).filter(p => !p._deleted).first();
    if (product) {
      return { product, quantity: 1 };
    }

    const variant = await db.product_variants.where('barcode').equals(barcode).filter(v => v.is_active && !v._deleted).first();
    if (variant) {
      const parent = await db.products.get(variant.product_id);
      if (parent && !parent._deleted) return { product: parent, quantity: 1, variant };
    }

    // 2. Multi-unit barcode
    const multiUnit = await db.product_barcodes.where('barcode').equals(barcode).filter(b => !b._deleted).first();
    if (multiUnit) {
      const parentProduct = await db.products.get(multiUnit.product_id);
      if (parentProduct && !parentProduct._deleted) {
        return { product: parentProduct, quantity: multiUnit.multiplier };
      }
    }

    // 3. Scale barcode
    const parsed = parseScaleBarcode(barcode);
    if (parsed) {
      // Find product by SKU (Item Code)
      const scaleProduct = await db.products.where('sku').equals(parsed.sku).filter(p => !p._deleted).first();
      
      if (scaleProduct) {
        if (parsed.type === 'price_embedded') {
          // Price embedded: Quantity = Total Price / Unit Price
          // Example: Meat pack costs $12.50, Unit price is $25.00/kg -> 0.5kg
          const quantity = scaleProduct.sale_price > 0 
            ? Number((parsed.value / scaleProduct.sale_price).toFixed(3))
            : 1;
            
          return { 
            product: scaleProduct, 
            quantity, 
            priceOverride: undefined, // We calculate quantity, so price comes from qty * unit_price
            isScaleItem: true
          };
        } else if (parsed.type === 'weight_embedded') {
          // Weight embedded: Quantity is the weight
          return { 
            product: scaleProduct, 
            quantity: parsed.value,
            isScaleItem: true
          };
        }
      }
    }

    return null;
  }

  /** Prices the cart with the promotions that run right now. See pricing.ts for the rules. */
  async applyPromotions(cartItems: CartItem[]): Promise<CartItem[]> {
    return priceCart(cartItems, await this.getActivePromotions());
  }

  /** Promotions that run right now: switched on, within their dates, days and hours, and not used up */
  async getActivePromotions(): Promise<Promotion[]> {
    const now = new Date();
    return db.promotions.filter(p => !p._deleted && isPromotionRunning(p, now)).toArray();
  }
}

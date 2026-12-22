import { db } from '../database/dexieDb';

const DEMO_PRODUCTS = [
  { name: 'Coca Cola 330ml', barcode: '5449000000996', sku: 'COKE-330', cost_price: 0.80, sale_price: 1.50, stock_quantity: 100, min_stock_level: 20 },
  { name: 'Sprite 330ml', barcode: '5449000017883', sku: 'SPRITE-330', cost_price: 0.75, sale_price: 1.50, stock_quantity: 85, min_stock_level: 20 },
  { name: 'Fanta Orange 330ml', barcode: '5449000000446', sku: 'FANTA-330', cost_price: 0.75, sale_price: 1.50, stock_quantity: 78, min_stock_level: 20 },
  { name: 'Water 500ml', barcode: '5449000214911', sku: 'WATER-500', cost_price: 0.30, sale_price: 0.80, stock_quantity: 200, min_stock_level: 50 },
  { name: 'Coffee Cappuccino', barcode: '8410054906076', sku: 'COFFEE-CAP', cost_price: 1.20, sale_price: 2.50, stock_quantity: 45, min_stock_level: 15 },
  { name: 'Chocolate Bar Milka', barcode: '7622300441265', sku: 'CHOC-MILKA', cost_price: 0.90, sale_price: 1.80, stock_quantity: 55, min_stock_level: 10 },
  { name: 'Chips Lay\'s Classic', barcode: '5000328942926', sku: 'CHIPS-LAYS', cost_price: 0.70, sale_price: 1.40, stock_quantity: 120, min_stock_level: 30 },
  { name: 'Energy Drink RedBull', barcode: '9002490100070', sku: 'ENERGY-RB', cost_price: 1.50, sale_price: 3.00, stock_quantity: 60, min_stock_level: 15 },
  { name: 'Sandwich Ham & Cheese', barcode: '2000000000001', sku: 'SAND-HC', cost_price: 2.00, sale_price: 4.50, stock_quantity: 15, min_stock_level: 5 },
  { name: 'Juice Orange 1L', barcode: '5449000131805', sku: 'JUICE-OR', cost_price: 1.80, sale_price: 3.50, stock_quantity: 35, min_stock_level: 10 },
  { name: 'Gum Orbit', barcode: '8000500050002', sku: 'GUM-ORBIT', cost_price: 0.40, sale_price: 1.00, stock_quantity: 90, min_stock_level: 20 },
  { name: 'Ice Cream Magnum', barcode: '8714100699492', sku: 'ICE-MAGNUM', cost_price: 1.50, sale_price: 3.20, stock_quantity: 40, min_stock_level: 10 },
  { name: 'Bread White', barcode: '2100000000001', sku: 'BREAD-W', cost_price: 0.60, sale_price: 1.20, stock_quantity: 25, min_stock_level: 5 },
  { name: 'Milk 1L', barcode: '5449000096517', sku: 'MILK-1L', cost_price: 1.20, sale_price: 2.30, stock_quantity: 50, min_stock_level: 15 },
  { name: 'Beer Heineken 330ml', barcode: '8710103862048', sku: 'BEER-HEIN', cost_price: 1.00, sale_price: 2.20, stock_quantity: 72, min_stock_level: 20, age_restricted: true },
  { name: 'Biscuits Oreo', barcode: '7622300996628', sku: 'BISCUIT-OREO', cost_price: 1.00, sale_price: 2.00, stock_quantity: 65, min_stock_level: 15 },
  { name: 'Shampoo Head & Shoulders', barcode: '8001841459684', sku: 'SHAMPOO-HS', cost_price: 3.50, sale_price: 6.80, stock_quantity: 25, min_stock_level: 10 },
  { name: 'Soap Dove', barcode: '8717644249888', sku: 'SOAP-DOVE', cost_price: 1.20, sale_price: 2.50, stock_quantity: 0, min_stock_level: 15 },
  { name: 'Toothpaste Colgate', barcode: '8714789732527', sku: 'TOOTHPASTE-COL', cost_price: 2.00, sale_price: 4.20, stock_quantity: 30, min_stock_level: 12 },
  { name: 'Yogurt Danone', barcode: '3033710074426', sku: 'YOGURT-DAN', cost_price: 0.80, sale_price: 1.60, stock_quantity: 40, min_stock_level: 20 },
  { name: 'Cheese Gouda', barcode: '8711200242207', sku: 'CHEESE-GOUDA', cost_price: 4.50, sale_price: 8.90, stock_quantity: 18, min_stock_level: 8 },
  { name: 'Eggs (12 pack)', barcode: '2200000000001', sku: 'EGGS-12', cost_price: 2.50, sale_price: 4.80, stock_quantity: 55, min_stock_level: 15 },
];

const DEMO_CUSTOMERS = [
  { name: 'John Doe', email: 'john@example.com', phone: '+359888123456', points: 150, credit_balance: 50 },
  { name: 'Jane Smith', email: 'jane@example.com', phone: '+359888234567', points: 320, credit_balance: 100 },
  { name: 'Ali Yılmaz', email: 'ali@example.com', phone: '+359888345678', points: 85, credit_balance: 25 },
  { name: 'Ayşe Demir', email: 'ayse@example.com', phone: '+359888456789', points: 420, credit_balance: 60 },
  { name: 'Mehmet Kaya', email: 'mehmet@example.com', phone: '+359888567890', points: 200, credit_balance: 0 },
];

export const DemoDataService = {
  /**
   * Adds sample products and customers for trying the app out. Only fills empty
   * tables, never changes or removes data, and creates no accounts.
   */
  async seed(workspaceId: string): Promise<{ products: number; customers: number }> {
    const base = () => ({
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      updated_at: new Date().toISOString(),
      _synced: false,
      _dirty: true,
    });

    return db.transaction('rw', db.products, db.customers, async () => {
      const added = { products: 0, customers: 0 };
      if ((await db.products.count()) === 0) {
        await db.products.bulkAdd(
          DEMO_PRODUCTS.map(p => ({ is_quick_key: false, age_restricted: false, ...p, ...base() })),
        );
        added.products = DEMO_PRODUCTS.length;
      }
      if ((await db.customers.count()) === 0) {
        await db.customers.bulkAdd(
          DEMO_CUSTOMERS.map(c => ({
            tier: 'bronze' as const, total_spent: 0, visit_count: 0, tags: [], ...c, ...base(),
          })),
        );
        added.customers = DEMO_CUSTOMERS.length;
      }
      return added;
    });
  },
};

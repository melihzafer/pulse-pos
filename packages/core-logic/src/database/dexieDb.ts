import Dexie, { Table } from 'dexie';
import { DEFAULT_WORKSPACE_ID, PLACEHOLDER_WORKSPACE_ID } from './workspace';
import type { 
  Product, Sale, SaleItem, StockMovement, Workspace, ParkedSale, Shift, CashTransaction, 
  Customer, ProductBarcode, Promotion, Supplier, ProductSupplier, PurchaseOrder, PurchaseOrderItem,
  GiftCard, CreditTransaction, LayawayOrder, LayawayOrderItem, LayawayPayment,
  Location, StockTransfer, StockTransferItem, LocationPricing,
  User, Role, Permission, TimeClockEntry, ActivityLog,
  TaxRule, Return, ReturnItem, CashSession, CashMovement, WorkspaceSettings,
  ProductVariant, VariantAttribute,
  CustomerDebtAccount, DebtTransaction,
  StockReconciliation, ReconciliationCount, StockAdjustment,
  ProductBatch, BatchTransaction,
  CommissionRate, CommissionEarned, CommissionPayout
} from '../types';

// Extended types for local storage with sync metadata
export interface LocalProduct extends Product {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalProductBarcode extends ProductBarcode {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalPromotion extends Promotion {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalSale extends Sale {
  _synced?: boolean;
  _dirty?: boolean;
  synced_at?: string;
  fiscal_receipt_number?: string;
  fiscal_receipt_generated_at?: string;
  tax_amount?: number;
  subtotal_before_tax?: number;
}

export interface LocalSaleItem extends SaleItem {
  _synced?: boolean;
}

export interface LocalStockMovement extends StockMovement {
  _synced?: boolean;
  synced_at?: string;
}

export interface LocalWorkspace extends Workspace {
  _synced?: boolean;
}

export interface LocalShift extends Shift {
  _synced?: boolean;
  _dirty?: boolean;
}

export interface LocalCashTransaction extends CashTransaction {
  _synced?: boolean;
}

export interface LocalCustomer extends Customer {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface PayItForwardItem {
  id: string;
  product_id: string;
  product_name: string;
  price: number;
  status: 'available' | 'redeemed' | 'cancelled';
  created_at: string;
  redeemed_at?: string;
  customer_id?: string;
  note?: string;
  _synced?: boolean;
  _dirty?: boolean;
}

/** Failed login counter per account. Local to the device, never synced. */
export interface LoginThrottleState {
  id: string;
  failures: number;
  locked_until: number;
}

export interface Cashier {
  id: string;
  workspace_id: string;
  username: string;
  pin_code: string; // bcrypt hash of a 4-6 digit PIN (plain digits before migration)
  full_name: string;
  is_active: boolean;
  role: 'admin' | 'manager' | 'cashier';
  created_at: string;
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalSupplier extends Supplier {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalProductSupplier extends ProductSupplier {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalPurchaseOrder extends PurchaseOrder {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalPurchaseOrderItem extends PurchaseOrderItem {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalGiftCard extends GiftCard {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalCreditTransaction extends CreditTransaction {
  _synced?: boolean;
}

export interface LocalLayawayOrder extends LayawayOrder {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalLayawayOrderItem extends LayawayOrderItem {
  _synced?: boolean;
}

export interface LocalLayawayPayment extends LayawayPayment {
  _synced?: boolean;
}

export interface LocalLocation extends Location {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalStockTransfer extends StockTransfer {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

/** Units of one batch record that are away from the shelf of this computer */
export interface HeldBatch {
  batch_id: string;
  quantity: number;
}

export interface LocalStockTransferItem extends StockTransferItem {
  variant_id?: string;
  /** The batches the goods were taken from when sent */
  batches?: HeldBatch[];
  _synced?: boolean;
  _dirty?: boolean;
}

/** Stock held in a shop other than the one this computer stands in. See StockTransferService. */
export interface LocationStock {
  /** location_id:product_id:variant_id */
  id: string;
  workspace_id: string;
  location_id: string;
  product_id: string;
  variant_id?: string;
  quantity: number;
  /** Batches of these units. The batch records themselves only count what is on the shelf. */
  batches?: HeldBatch[];
  updated_at: string;
  _synced?: boolean;
  _dirty?: boolean;
}

export interface LocalLocationPricing extends LocationPricing {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

// Phase 6: Employee Management & RBAC
export interface LocalUser extends User {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalRole extends Role {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalPermission extends Permission {
  _synced?: boolean;
}

export interface LocalTimeClockEntry extends TimeClockEntry {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalActivityLog extends ActivityLog {
  _synced?: boolean;
}

// Phase 1: Tax, Returns, Cash Management, Setup
export interface LocalTaxRule extends TaxRule {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalReturn extends Return {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalReturnItem extends ReturnItem {
  _synced?: boolean;
  _dirty?: boolean;
}

export interface LocalCashSession extends CashSession {
  _synced?: boolean;
  _dirty?: boolean;
}

export interface LocalCashMovement extends CashMovement {
  _synced?: boolean;
  _dirty?: boolean;
}

export interface LocalWorkspaceSettings extends WorkspaceSettings {
  _synced?: boolean;
  _dirty?: boolean;
}

// Phase 2: Product Variants
export interface LocalProductVariant extends ProductVariant {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalVariantAttribute extends VariantAttribute {
  _synced?: boolean;
  _dirty?: boolean;
}

// Phase 2: Customer Debt
export interface LocalCustomerDebtAccount extends CustomerDebtAccount {
  _synced?: boolean;
  _dirty?: boolean;
}

export interface LocalDebtTransaction extends DebtTransaction {
  _synced?: boolean;
  _dirty?: boolean;
}

// Phase 2: Stock Reconciliation
export interface LocalStockReconciliation extends StockReconciliation {
  _synced?: boolean;
  _dirty?: boolean;
}

export interface LocalReconciliationCount extends ReconciliationCount {
  _synced?: boolean;
  _dirty?: boolean;
}

export interface LocalStockAdjustment extends StockAdjustment {
  _synced?: boolean;
  _dirty?: boolean;
}

// Phase 2: Batch Tracking
export interface LocalProductBatch extends ProductBatch {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalBatchTransaction extends BatchTransaction {
  _synced?: boolean;
  _dirty?: boolean;
}

// Phase 2: Commission
export interface LocalCommissionRate extends CommissionRate {
  _synced?: boolean;
  _dirty?: boolean;
  _deleted?: boolean;
}

export interface LocalCommissionEarned extends CommissionEarned {
  _synced?: boolean;
  _dirty?: boolean;
}

export interface LocalCommissionPayout extends CommissionPayout {
  _synced?: boolean;
  _dirty?: boolean;
}

export interface SyncMetadata {
  id?: number;
  key: string; // e.g., 'products_last_sync', 'sales_last_sync'
  value: string; // ISO timestamp or other value
  updated_at: Date;
}

export class PulseDatabase extends Dexie {
  products!: Table<LocalProduct, string>;
  sales!: Table<LocalSale, string>;
  sale_items!: Table<LocalSaleItem, string>;
  stock_movements!: Table<LocalStockMovement, string>;
  workspaces!: Table<LocalWorkspace, string>;
  sync_metadata!: Table<SyncMetadata, number>;
  parked_sales!: Table<ParkedSale, string>;
  shifts!: Table<LocalShift, string>;
  cash_transactions!: Table<LocalCashTransaction, string>;
  customers!: Table<LocalCustomer, string>;
  pay_it_forward!: Table<PayItForwardItem, string>;
  product_barcodes!: Table<LocalProductBarcode, string>;
  promotions!: Table<LocalPromotion, string>;
  cashiers!: Table<Cashier, string>;
  suppliers!: Table<LocalSupplier, string>;
  product_suppliers!: Table<LocalProductSupplier, string>;
  purchase_orders!: Table<LocalPurchaseOrder, string>;
  purchase_order_items!: Table<LocalPurchaseOrderItem, string>;
  gift_cards!: Table<LocalGiftCard, string>;
  credit_transactions!: Table<LocalCreditTransaction, string>;
  layaway_orders!: Table<LocalLayawayOrder, string>;
  layaway_order_items!: Table<LocalLayawayOrderItem, string>;
  layaway_payments!: Table<LocalLayawayPayment, string>;
  locations!: Table<LocalLocation, string>;
  stock_transfers!: Table<LocalStockTransfer, string>;
  stock_transfer_items!: Table<LocalStockTransferItem, string>;
  location_pricing!: Table<LocalLocationPricing, string>;
  // Phase 6: Employee Management & RBAC
  users!: Table<LocalUser, string>;
  roles!: Table<LocalRole, string>;
  permissions!: Table<LocalPermission, string>;
  time_clock_entries!: Table<LocalTimeClockEntry, string>;
  activity_logs!: Table<LocalActivityLog, string>;
  // Phase 1 Fix: Tax, Returns, Cash Management, Setup
  tax_rules!: Table<LocalTaxRule, string>;
  returns!: Table<LocalReturn, string>;
  return_items!: Table<LocalReturnItem, string>;
  cash_sessions!: Table<LocalCashSession, string>;
  cash_movements!: Table<LocalCashMovement, string>;
  workspace_settings!: Table<LocalWorkspaceSettings, string>;
  // Phase 2: Product Variants, Customer Debt, Stock Reconciliation, Batch Tracking, Commission
  product_variants!: Table<LocalProductVariant, string>;
  variant_attributes!: Table<LocalVariantAttribute, string>;
  customer_debt_accounts!: Table<LocalCustomerDebtAccount, string>;
  debt_transactions!: Table<LocalDebtTransaction, string>;
  stock_reconciliations!: Table<LocalStockReconciliation, string>;
  reconciliation_counts!: Table<LocalReconciliationCount, string>;
  stock_adjustments!: Table<LocalStockAdjustment, string>;
  product_batches!: Table<LocalProductBatch, string>;
  batch_transactions!: Table<LocalBatchTransaction, string>;
  commission_rates!: Table<LocalCommissionRate, string>;
  commission_earned!: Table<LocalCommissionEarned, string>;
  commission_payouts!: Table<LocalCommissionPayout, string>;
  login_throttle!: Table<LoginThrottleState, string>;
  location_stock!: Table<LocationStock, string>;

  constructor() {
    super('PulseDB');
    
    this.version(1).stores({
      products: 'id, workspace_id, barcode, name, *_synced, *_dirty, updated_at',
      sales: 'id, workspace_id, user_id, created_at, *_synced, *_dirty',
      sale_items: 'id, sale_id, product_id, *_synced',
      stock_movements: 'id, workspace_id, product_id, created_at, *_synced',
      workspaces: 'id, name, *_synced',
      sync_metadata: '++id, &key, updated_at',
    });

    this.version(2).stores({
      products: 'id, workspace_id, barcode, name, is_quick_key, *_synced, *_dirty, updated_at',
      parked_sales: 'id, parked_at'
    });

    this.version(3).stores({
      shifts: 'id, workspace_id, user_id, status, start_time, *_synced, *_dirty',
      cash_transactions: 'id, shift_id, type, created_at, *_synced'
    });

    this.version(4).stores({
      customers: 'id, workspace_id, phone, email, name, *_synced, *_dirty, updated_at',
      sales: 'id, workspace_id, user_id, customer_id, created_at, *_synced, *_dirty' // Updated to index customer_id
    });

    this.version(5).stores({
      pay_it_forward: 'id, product_id, status, created_at, *_synced, *_dirty'
    });

    this.version(6).stores({
      product_barcodes: 'id, product_id, barcode, *_synced, *_dirty',
      promotions: 'id, workspace_id, type, is_active, *_synced, *_dirty'
    });

    this.version(7).stores({
      cashiers: 'id, workspace_id, username, is_active, role, *_synced, *_dirty, *_deleted'
    });

    this.version(8).stores({
      customers: 'id, workspace_id, phone, email, name, tier, referral_code, *_synced, *_dirty, updated_at'
    }).upgrade(tx => {
      return tx.table('customers').toCollection().modify(customer => {
        customer.tier = customer.tier || 'bronze';
        customer.total_spent = customer.total_spent || 0;
        customer.visit_count = customer.visit_count || 0;
        customer.tags = customer.tags || [];
        customer.points = customer.points || 0;
        customer.notes = customer.notes || '';
      });
    });

    // Phase 3: Supplier Management
    this.version(9).stores({
      suppliers: 'id, workspace_id, name, is_active, *_synced, *_dirty, *_deleted',
      product_suppliers: 'id, product_id, supplier_id, is_preferred, *_synced, *_dirty'
    });

    // Phase 3: Purchase Order System
    this.version(10).stores({
      purchase_orders: 'id, workspace_id, supplier_id, po_number, status, order_date, *_synced, *_dirty',
      purchase_order_items: 'id, po_id, product_id, *_synced, *_dirty'
    });

    // Phase 4: Gift Card System
    this.version(11).stores({
      gift_cards: 'id, workspace_id, card_number, is_active, *_synced, *_dirty'
    });

    // Phase 4: Store Credit System
    this.version(12).stores({
      credit_transactions: 'id, workspace_id, customer_id, type, created_at, *_synced',
      customers: 'id, workspace_id, phone, email, name, tier, referral_code, *_synced, *_dirty, updated_at' // re-declare to add credit_balance
    }).upgrade(tx => {
      return tx.table('customers').toCollection().modify(customer => {
        customer.credit_balance = customer.credit_balance || 0;
      });
    });

    // Phase 4: Layaway System
    this.version(13).stores({
      layaway_orders: 'id, workspace_id, customer_id, order_number, status, created_at, *_synced, *_dirty',
      layaway_order_items: 'id, layaway_id, product_id, *_synced',
      layaway_payments: 'id, layaway_id, created_at, *_synced'
    });

    // Phase 5: Multi-Location Support
    this.version(14).stores({
      locations: 'id, workspace_id, name, is_active, *_synced, *_dirty, *_deleted',
      stock_transfers: 'id, workspace_id, from_location_id, to_location_id, transfer_number, status, requested_date, *_synced, *_dirty',
      stock_transfer_items: 'id, transfer_id, product_id, *_synced, *_dirty',
      location_pricing: 'id, location_id, product_id, is_active, *_synced, *_dirty',
      // Add location_id indexes to existing tables
      products: 'id, workspace_id, location_id, barcode, name, is_quick_key, *_synced, *_dirty, updated_at',
      sales: 'id, workspace_id, location_id, user_id, customer_id, created_at, *_synced, *_dirty',
      stock_movements: 'id, workspace_id, location_id, product_id, created_at, *_synced',
      shifts: 'id, workspace_id, location_id, user_id, status, start_time, *_synced, *_dirty'
    }).upgrade(tx => {
      // Get or create default location
      return tx.table('locations').count().then(count => {
        if (count === 0) {
          // Create default location
          const defaultLocation: LocalLocation = {
            id: crypto.randomUUID(),
            workspace_id: 'default-workspace', // Will be updated when workspace is known
            name: 'Main Location',
            is_active: true,
            timezone: 'Europe/Sofia',
            currency: 'BGN',
            created_at: new Date().toISOString(),
            _synced: false,
            _dirty: true,
          };
          return tx.table('locations').add(defaultLocation).then(locationId => {
            // Update existing records with location_id
            const updates = [
              tx.table('products').toCollection().modify((product: any) => {
                product.location_id = locationId;
              }),
              tx.table('sales').toCollection().modify((sale: any) => {
                sale.location_id = locationId;
              }),
              tx.table('stock_movements').toCollection().modify((movement: any) => {
                movement.location_id = locationId;
              }),
              tx.table('shifts').toCollection().modify((shift: any) => {
                shift.location_id = locationId;
              })
            ];
            return Promise.all(updates);
          });
        }
      });
    });

    // Phase 6: Employee Management & RBAC
    this.version(15).stores({
      users: 'id, workspace_id, username, email, location_id, role_id, is_active, pin_code, *_synced, *_dirty',
      roles: 'id, workspace_id, name, is_system, *_synced, *_dirty',
      permissions: 'id, key, category, *_synced',
      time_clock_entries: 'id, workspace_id, user_id, location_id, clock_in, is_approved, *_synced, *_dirty',
      activity_logs: 'id, workspace_id, user_id, action, entity_type, entity_id, created_at, *_synced'
    });

    this.version(16).stores({
      sales: 'id, workspace_id, location_id, user_id, customer_id, created_at, synced_at, *_synced, *_dirty'
    });

    // Fix: Add synced_at index to stock_movements (was missing in v16)
    this.version(17).stores({
      stock_movements: 'id, workspace_id, location_id, product_id, created_at, synced_at, *_synced'
    });

    // Phase 1 Fix: Tax rules, Returns, Cash Management, Workspace Settings
    this.version(18).stores({
      tax_rules: 'id, workspace_id, name, applies_to, is_default, is_active, *_synced, *_dirty',
      returns: 'id, workspace_id, location_id, original_sale_id, user_id, return_number, status, created_at, *_synced, *_dirty',
      return_items: 'id, return_id, product_id, original_sale_item_id, *_synced, *_dirty',
      cash_sessions: 'id, workspace_id, location_id, user_id, status, opened_at, *_synced, *_dirty',
      cash_movements: 'id, session_id, type, user_id, created_at, *_synced, *_dirty',
      workspace_settings: 'id, workspace_id, *_synced, *_dirty'
    });

    // Phase 2: Product Variants
    this.version(19).stores({
      product_variants: 'id, workspace_id, product_id, sku, barcode, is_active, *_synced, *_dirty',
      variant_attributes: 'id, workspace_id, product_id, *_synced, *_dirty'
    });

    // Phase 2: Customer Debt/Credit Accounts
    this.version(20).stores({
      customer_debt_accounts: 'id, workspace_id, customer_id, status, is_active, *_synced, *_dirty',
      debt_transactions: 'id, workspace_id, account_id, customer_id, type, created_at, *_synced, *_dirty'
    });

    // Phase 2: Stock Reconciliation
    this.version(21).stores({
      stock_reconciliations: 'id, workspace_id, location_id, status, started_at, *_synced, *_dirty',
      reconciliation_counts: 'id, reconciliation_id, product_id, *_synced, *_dirty',
      stock_adjustments: 'id, workspace_id, location_id, product_id, reconciliation_id, created_at, *_synced, *_dirty'
    });

    // Phase 2: Batch/Lot Tracking
    this.version(22).stores({
      product_batches: 'id, workspace_id, product_id, location_id, expiry_date, is_expired, is_depleted, *_synced, *_dirty',
      batch_transactions: 'id, batch_id, type, created_at, *_synced, *_dirty'
    });

    // Phase 2: Commission Tracking
    this.version(23).stores({
      commission_rates: 'id, workspace_id, user_id, is_active, *_synced, *_dirty',
      commission_earned: 'id, workspace_id, user_id, sale_id, status, created_at, *_synced, *_dirty',
      commission_payouts: 'id, workspace_id, user_id, status, *_synced, *_dirty'
    });

    // Login lockout, and one workspace id for all local data (see workspace.ts)
    this.version(24).stores({
      login_throttle: 'id'
    }).upgrade(async tx => {
      // this.tables is the newest schema; cash_transactions only gets this index in v25
      const tables = this.tables.filter(table => 'workspace_id' in table.schema.idxByName && table.name !== 'cash_transactions');
      for (const { name } of tables) {
        await tx.table(name)
          .where('workspace_id')
          .equals(PLACEHOLDER_WORKSPACE_ID)
          .modify({ workspace_id: DEFAULT_WORKSPACE_ID });
      }
      // No index to search by yet, so every row is read
      await tx.table('cash_transactions').toCollection().modify((row: LocalCashTransaction) => {
        if (row.workspace_id === PLACEHOLDER_WORKSPACE_ID) row.workspace_id = DEFAULT_WORKSPACE_ID;
      });
    });

    // Scale barcodes look products up by sku. The daily report reads cash movements by
    // workspace. Every sale belongs to a location: older ones go to the first shop.
    this.version(25).stores({
      products: 'id, workspace_id, location_id, barcode, sku, name, is_quick_key, *_synced, *_dirty, updated_at',
      cash_transactions: 'id, shift_id, workspace_id, type, created_at, *_synced',
    }).upgrade(async tx => {
      const locations: LocalLocation[] = await tx.table('locations').toArray();
      const first = locations.filter((l) => !l._deleted).sort((a, b) => (a.created_at ?? '').localeCompare(b.created_at ?? ''))[0];
      if (!first) return; // the first sale creates one, see LocationService.getOrCreateDefaultLocation
      await tx.table('sales').toCollection().modify((sale: LocalSale) => {
        sale.location_id ??= first.id;
      });
    });

    // Stock kept in the other shops, filled by transfers. No workspace_id index: the v24
    // upgrade visits every table that has one, and this one does not exist that early.
    this.version(26).stores({
      location_stock: 'id, location_id, product_id',
    });
  }
}

export const db = new PulseDatabase();

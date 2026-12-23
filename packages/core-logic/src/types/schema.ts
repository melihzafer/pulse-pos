import { z } from 'zod';

// --- Database Enums ---
export const PaymentMethodSchema = z.enum(['cash', 'card', 'food_voucher', 'split']);
export type PaymentMethod = z.infer<typeof PaymentMethodSchema>;

/** How one part of a sale was paid. Only `cash` ever touches the drawer. */
export const TenderSchema = z.enum(['cash', 'card', 'food_voucher', 'gift_card', 'store_credit', 'on_account', 'layaway']);
export type Tender = z.infer<typeof TenderSchema>;

export const SaleStatusSchema = z.enum(['completed', 'refunded', 'void']);
export type SaleStatus = z.infer<typeof SaleStatusSchema>;

export const StockMovementReasonSchema = z.enum(['sale', 'restock', 'waste', 'correction', 'return']);
export type StockMovementReason = z.infer<typeof StockMovementReasonSchema>;

export const ShiftStatusSchema = z.enum(['open', 'closed']);
export type ShiftStatus = z.infer<typeof ShiftStatusSchema>;

export const CashTransactionTypeSchema = z.enum(['sale', 'refund', 'pay_in', 'pay_out']);
export type CashTransactionType = z.infer<typeof CashTransactionTypeSchema>;

export const StockAdjustmentReasonSchema = z.enum(['damaged', 'expired', 'theft', 'counting_error', 'promotion', 'sample', 'other']);
export type StockAdjustmentReason = z.infer<typeof StockAdjustmentReasonSchema>;

// --- Domain Models ---

export const WorkspaceSchema = z.object({
  id: z.string().uuid(),
  name: z.string().min(1),
  currency_code: z.string().default('BGN'),
  created_at: z.string().datetime().optional(),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const ProductSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  location_id: z.string().uuid().optional(), // Phase 5: Multi-location support
  name: z.string().min(1),
  barcode: z.string().optional(),
  sku: z.string().optional(),
  cost_price: z.number().min(0),
  sale_price: z.number().min(0),
  stock_quantity: z.number(),
  min_stock_level: z.number().default(5),
  category_id: z.string().uuid().optional(),
  updated_at: z.string().datetime().optional(),
  is_quick_key: z.boolean().default(false),
  quick_key_color: z.string().optional(),
  age_restricted: z.boolean().default(false),
  deposit_sku_id: z.string().uuid().optional(),
});
export type Product = z.infer<typeof ProductSchema>;

export const ProductBarcodeSchema = z.object({
  id: z.string().uuid(),
  product_id: z.string().uuid(),
  barcode: z.string().min(1),
  multiplier: z.number().default(1), // e.g., 1 for unit, 6 for case
  created_at: z.string().datetime().optional(),
});
export type ProductBarcode = z.infer<typeof ProductBarcodeSchema>;

export const PromotionTypeSchema = z.enum(['bogo', 'discount_percent', 'fixed_amount', 'bundle', 'tiered', 'happy_hour']);
export type PromotionType = z.infer<typeof PromotionTypeSchema>;

export const PromotionSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  name: z.string().min(1),
  description: z.string().optional(),
  type: PromotionTypeSchema,
  rules: z.any(), // JSON blob for flexible rules
  start_date: z.string().datetime().optional(),
  end_date: z.string().datetime().optional(),
  is_active: z.boolean().default(true),
  priority: z.number().default(0),
  min_purchase_amount: z.number().optional(), // Minimum cart total to apply
  max_uses: z.number().optional(), // Maximum number of times this promo can be used
  times_used: z.number().default(0), // Track usage count
  target_variants: z.array(z.string()).optional(), // Product IDs or variant codes this applies to
  conditions: z.object({
    days_of_week: z.array(z.number()).optional(), // 0-6 (Sunday-Saturday)
    time_range: z.object({
      start: z.string().optional(), // HH:mm format
      end: z.string().optional(),
    }).optional(),
    customer_groups: z.array(z.string()).optional(), // Future: VIP, Member, etc.
  }).optional(),
  created_at: z.string().datetime().optional(),
});
export type Promotion = z.infer<typeof PromotionSchema>;

export const CartItemSchema = z.object({
  id: z.string().uuid(),
  product: ProductSchema,
  quantity: z.number(),
  subtotal: z.number(),
  isPayItForward: z.boolean().optional(),
  redeemedFromPifId: z.string().optional(),
  priceOverride: z.number().optional(),
  discount: z.number().optional(),
  appliedPromotionId: z.string().optional(),
  /** Set on a line that sells a gift card. The card is created when the sale is stored. */
  giftCard: z.object({ number: z.string(), amount: z.number() }).optional(),
  /** Set when a variant of the product is sold. Price and stock come from the variant. */
  variant: z.object({ id: z.string(), name: z.string() }).optional(),
});
export type CartItem = z.infer<typeof CartItemSchema>;

export const ParkedSaleSchema = z.object({
  id: z.string().uuid(),
  items: z.array(CartItemSchema),
  parked_at: z.string().datetime(),
  note: z.string().optional(),
  customer_id: z.string().optional(),
  user_id: z.string().optional(),
});
export type ParkedSale = z.infer<typeof ParkedSaleSchema>;

export const SaleItemSchema = z.object({
  /** VAT percentage inside this line, as it was when sold */
  tax_rate: z.number().optional(),
  id: z.string().uuid(),
  sale_id: z.string().uuid(),
  product_id: z.string().uuid(),
  product_name_snapshot: z.string(),
  cost_snapshot: z.number(),
  price_snapshot: z.number(),
  quantity: z.number(),
  /** Taken off the whole line, not off one unit */
  discount: z.number().optional(),
  variant_id: z.string().optional(),
  promotion_id: z.string().optional(),
  gift_card_number: z.string().optional(),
  /** A gift paid for the next person: it waits on the pay-it-forward shelf */
  is_pay_it_forward: z.boolean().optional(),
});
export type SaleItem = z.infer<typeof SaleItemSchema>;

export const SalePaymentSchema = z.object({
  method: TenderSchema,
  amount: z.number(),
  /** The gift card number, for gift_card */
  reference: z.string().optional(),
});
export type SalePayment = z.infer<typeof SalePaymentSchema>;

export const CustomerSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  name: z.string().min(1),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  points: z.number().default(0),
  created_at: z.string().datetime().optional(),
  updated_at: z.string().datetime().optional(),
  // Phase 2 additions
  birth_date: z.string().optional(),
  tier: z.enum(['bronze', 'silver', 'gold', 'platinum']).default('bronze'),
  total_spent: z.number().default(0),
  visit_count: z.number().default(0),
  last_visit_date: z.string().datetime().optional(),
  preferences: z.any().optional(),
  tags: z.array(z.string()).default([]),
  referral_code: z.string().optional(),
  referred_by: z.string().uuid().optional(),
  notes: z.string().optional(),
  // Phase 4 additions
  credit_balance: z.number().default(0),
});
export type Customer = z.infer<typeof CustomerSchema>;

export const SaleSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  location_id: z.string().uuid().optional(), // Phase 5: Multi-location support
  user_id: z.string().uuid().optional(),
  customer_id: z.string().uuid().optional(), // Added customer_id
  total_amount: z.number(),
  payment_method: PaymentMethodSchema,
  payments: z.array(SalePaymentSchema).optional(),
  status: SaleStatusSchema.default('completed'),
  synced_at: z.string().datetime().optional(),
  created_at: z.string().datetime().optional(),
  items: z.array(SaleItemSchema).optional(), // For UI convenience
  /** Short number for people, such as 000123. Older sales have none. */
  receipt_number: z.string().optional(),
  /** VAT contained in total_amount */
  tax_amount: z.number().optional(),
  tax_rate: z.number().optional(),
  cash_tendered: z.number().optional(),
  change_given: z.number().optional(),
  /** Sum of all refunds so far */
  refunded_amount: z.number().optional(),
});
export type Sale = z.infer<typeof SaleSchema>;

export const StockMovementSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  location_id: z.string().uuid().optional(), // Phase 5: Multi-location support
  product_id: z.string().uuid(),
  quantity_change: z.number(),
  reason: StockMovementReasonSchema,
  reference_id: z.string().uuid().optional(),
  created_at: z.string().datetime().optional(),
  // Phase 3.3 additions for batch tracking
  batch_number: z.string().optional(),
  expiration_date: z.string().datetime().optional(),
  adjustment_reason: StockAdjustmentReasonSchema.optional(),
  adjustment_notes: z.string().optional(),
  adjustment_photo_url: z.string().optional(),
});
export type StockMovement = z.infer<typeof StockMovementSchema>;

export const ShiftSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  location_id: z.string().uuid().optional(), // Phase 5: Multi-location support
  user_id: z.string().uuid().optional(),
  start_time: z.string().datetime(),
  end_time: z.string().datetime().optional(),
  start_cash: z.number(),
  end_cash_expected: z.number().optional(),
  end_cash_actual: z.number().optional(),
  status: ShiftStatusSchema.default('open'),
  notes: z.string().optional(),
  closed_by: z.string().optional(),
});
export type Shift = z.infer<typeof ShiftSchema>;

export const CashTransactionSchema = z.object({
  id: z.string().uuid(),
  /** Empty when no shift was open */
  shift_id: z.string(),
  type: CashTransactionTypeSchema,
  /** Always positive. The type says which way the money moved. */
  amount: z.number(),
  reason: z.string().optional(),
  created_at: z.string().datetime(),
  workspace_id: z.string().optional(),
  user_id: z.string().optional(),
  /** Missing means cash. Other methods are kept for the daily report and never count in the drawer. */
  method: TenderSchema.optional(),
  /** Missing means a manual pay-in or pay-out */
  source: z.enum(['manual', 'return', 'layaway', 'debt']).optional(),
  reference_id: z.string().optional(),
});
export type CashTransaction = z.infer<typeof CashTransactionSchema>;

// --- Phase 3: Supplier & Purchase Order Schemas ---

export const PaymentTermsSchema = z.enum(['cash', 'net15', 'net30', 'net60']);
export type PaymentTerms = z.infer<typeof PaymentTermsSchema>;

export const SupplierSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  name: z.string().min(1),
  contact_person: z.string().optional(),
  email: z.string().email().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
  payment_terms: PaymentTermsSchema.default('cash'),
  lead_time_days: z.number().default(7),
  is_active: z.boolean().default(true),
  notes: z.string().optional(),
  created_at: z.string().datetime().optional(),
  updated_at: z.string().datetime().optional(),
});
export type Supplier = z.infer<typeof SupplierSchema>;

export const ProductSupplierSchema = z.object({
  id: z.string().uuid(),
  product_id: z.string().uuid(),
  supplier_id: z.string().uuid(),
  supplier_sku: z.string().optional(),
  cost_price: z.number().min(0),
  is_preferred: z.boolean().default(false),
  min_order_quantity: z.number().default(1),
  created_at: z.string().datetime().optional(),
});
export type ProductSupplier = z.infer<typeof ProductSupplierSchema>;

export const PurchaseOrderStatusSchema = z.enum(['draft', 'sent', 'confirmed', 'received', 'cancelled']);
export type PurchaseOrderStatus = z.infer<typeof PurchaseOrderStatusSchema>;

export const PurchaseOrderSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  po_number: z.string(), // auto-generated PO-001, PO-002
  supplier_id: z.string().uuid(),
  status: PurchaseOrderStatusSchema.default('draft'),
  order_date: z.string().datetime(),
  expected_delivery_date: z.string().datetime().optional(),
  actual_delivery_date: z.string().datetime().optional(),
  subtotal: z.number(),
  tax: z.number().default(0),
  shipping: z.number().default(0),
  total: z.number(),
  notes: z.string().optional(),
  created_by: z.string().uuid().optional(),
  created_at: z.string().datetime().optional(),
  updated_at: z.string().datetime().optional(),
});
export type PurchaseOrder = z.infer<typeof PurchaseOrderSchema>;

export const PurchaseOrderItemSchema = z.object({
  id: z.string().uuid(),
  po_id: z.string().uuid(),
  product_id: z.string().uuid(),
  product_name: z.string(), // snapshot
  quantity_ordered: z.number(),
  quantity_received: z.number().default(0),
  unit_cost: z.number(),
  total_cost: z.number(),
  notes: z.string().optional(),
});
export type PurchaseOrderItem = z.infer<typeof PurchaseOrderItemSchema>;

// --- Phase 4: Payment & Financial Schemas ---

export const GiftCardSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  card_number: z.string(), // barcode format
  balance: z.number(),
  original_amount: z.number(),
  is_active: z.boolean().default(true),
  issued_date: z.string().datetime(),
  last_used_date: z.string().datetime().optional(),
  issued_by_user_id: z.string().uuid().optional(),
  sold_to_customer_id: z.string().uuid().optional(),
  notes: z.string().optional(),
  created_at: z.string().datetime().optional(),
});
export type GiftCard = z.infer<typeof GiftCardSchema>;

export const CreditTransactionTypeSchema = z.enum(['issued', 'redeemed', 'expired', 'adjusted']);
export type CreditTransactionType = z.infer<typeof CreditTransactionTypeSchema>;

export const CreditTransactionSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  customer_id: z.string().uuid(),
  type: CreditTransactionTypeSchema,
  amount: z.number(),
  balance_after: z.number(),
  reason: z.string().optional(),
  reference_id: z.string().uuid().optional(), // sale_id or refund_id
  created_by: z.string().uuid().optional(),
  created_at: z.string().datetime(),
});
export type CreditTransaction = z.infer<typeof CreditTransactionSchema>;

export const LayawayOrderStatusSchema = z.enum(['active', 'completed', 'cancelled']);
export type LayawayOrderStatus = z.infer<typeof LayawayOrderStatusSchema>;

export const LayawayOrderSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  order_number: z.string(), // auto-generated LAY-001
  customer_id: z.string().uuid(),
  user_id: z.string().uuid(), // cashier who created the layaway
  status: LayawayOrderStatusSchema.default('active'),
  subtotal: z.number(),
  tax: z.number(),
  total: z.number(),
  deposit_amount: z.number(),
  balance_due: z.number(),
  deposit_percentage: z.number().default(20),
  restocking_fee_percent: z.number().default(10),
  created_at: z.string().datetime(),
  completed_at: z.string().datetime().optional(),
  cancelled_at: z.string().datetime().optional(),
  notes: z.string().optional(),
});
export type LayawayOrder = z.infer<typeof LayawayOrderSchema>;

export const LayawayOrderItemSchema = z.object({
  id: z.string().uuid(),
  layaway_id: z.string().uuid(),
  product_id: z.string().uuid(),
  product_name: z.string(), // snapshot
  quantity: z.number(),
  unit_price: z.number(),
  subtotal: z.number(),
});
export type LayawayOrderItem = z.infer<typeof LayawayOrderItemSchema>;

export const LayawayPaymentSchema = z.object({
  id: z.string().uuid(),
  layaway_id: z.string().uuid(),
  amount: z.number(),
  payment_date: z.string().datetime(),
  payment_method: PaymentMethodSchema.optional(),
  notes: z.string().optional(),
});
export type LayawayPayment = z.infer<typeof LayawayPaymentSchema>;

// --- Phase 5: Multi-Location Support Schemas ---

export const LocationSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  name: z.string().min(1),
  address: z.string().optional(),
  phone: z.string().optional(),
  email: z.string().email().optional(),
  manager_user_id: z.string().uuid().optional(),
  timezone: z.string().default('Europe/Sofia'),
  currency: z.string().default('BGN'),
  is_active: z.boolean().default(true),
  created_at: z.string().datetime().optional(),
  updated_at: z.string().datetime().optional(),
});
export type Location = z.infer<typeof LocationSchema>;

export const StockTransferStatusSchema = z.enum(['requested', 'approved', 'shipped', 'received', 'cancelled']);
export type StockTransferStatus = z.infer<typeof StockTransferStatusSchema>;

export const StockTransferSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  transfer_number: z.string(), // auto-generated TRF-001
  from_location_id: z.string().uuid(),
  to_location_id: z.string().uuid(),
  status: StockTransferStatusSchema.default('requested'),
  requested_by_user_id: z.string().uuid(),
  approved_by_user_id: z.string().uuid().optional(),
  requested_date: z.string().datetime(),
  approved_date: z.string().datetime().optional(),
  shipped_date: z.string().datetime().optional(),
  received_date: z.string().datetime().optional(),
  notes: z.string().optional(),
  created_at: z.string().datetime().optional(),
  updated_at: z.string().datetime().optional(),
});
export type StockTransfer = z.infer<typeof StockTransferSchema>;

export const StockTransferItemSchema = z.object({
  id: z.string().uuid(),
  transfer_id: z.string().uuid(),
  product_id: z.string().uuid(),
  product_name: z.string(), // snapshot
  quantity_requested: z.number(),
  quantity_approved: z.number().default(0),
  quantity_received: z.number().default(0),
  notes: z.string().optional(),
});
export type StockTransferItem = z.infer<typeof StockTransferItemSchema>;

export const LocationPricingSchema = z.object({
  id: z.string().uuid(),
  location_id: z.string().uuid(),
  product_id: z.string().uuid(),
  sale_price: z.number().min(0),
  is_active: z.boolean().default(true),
  created_at: z.string().datetime().optional(),
  updated_at: z.string().datetime().optional(),
});
export type LocationPricing = z.infer<typeof LocationPricingSchema>;

// --- Phase 6: Employee Management & RBAC Schemas ---

export const UserRoleSchema = z.enum(['admin', 'manager', 'cashier', 'stock_clerk']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const PermissionCategorySchema = z.enum(['pos', 'inventory', 'reports', 'settings', 'customers', 'employees', 'suppliers', 'locations']);
export type PermissionCategory = z.infer<typeof PermissionCategorySchema>;

export const PermissionSchema = z.object({
  id: z.string().uuid(),
  key: z.string(), // e.g., 'pos.sell', 'inventory.edit', 'reports.view'
  name: z.string(),
  description: z.string().optional(),
  category: PermissionCategorySchema,
});
export type Permission = z.infer<typeof PermissionSchema>;

export const RoleSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  name: z.string().min(1),
  description: z.string().optional(),
  permissions: z.array(z.string()), // Array of permission keys
  is_system: z.boolean().default(false), // System roles can't be deleted
  created_at: z.string().datetime().optional(),
  updated_at: z.string().datetime().optional(),
});
export type Role = z.infer<typeof RoleSchema>;

export const UserSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  username: z.string().min(3),
  email: z.string().email().optional(),
  password_hash: z.string(), // bcrypt hashed
  full_name: z.string(),
  employee_id: z.string().optional(), // Company internal ID
  location_id: z.string().uuid().optional(), // Assigned location
  role_id: z.string().uuid(),
  is_active: z.boolean().default(true),
  pin_code: z.string().optional(), // bcrypt hash of a 4-6 digit PIN
  commission_rate: z.number().default(0), // Commission % (0-100)
  hourly_rate: z.number().optional(), // For payroll
  last_login: z.string().datetime().optional(),
  created_at: z.string().datetime().optional(),
  updated_at: z.string().datetime().optional(),
});
export type User = z.infer<typeof UserSchema>;

export const TimeClockEntrySchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  user_id: z.string().uuid(),
  location_id: z.string().uuid().optional(),
  clock_in: z.string().datetime(),
  clock_out: z.string().datetime().optional(),
  break_minutes: z.number().default(0),
  total_hours: z.number().optional(), // Calculated on clock out
  overtime_hours: z.number().default(0),
  notes: z.string().optional(),
  approved_by: z.string().uuid().optional(),
  is_approved: z.boolean().default(false),
  created_at: z.string().datetime().optional(),
});
export type TimeClockEntry = z.infer<typeof TimeClockEntrySchema>;

export const ActivityLogActionSchema = z.enum([
  'create', 'update', 'delete', 'login', 'logout', 'refund', 'void', 
  'discount', 'price_override', 'stock_adjust', 'permission_change',
  'clock_in', 'clock_out', 'settings_change'
]);
export type ActivityLogAction = z.infer<typeof ActivityLogActionSchema>;

export const ActivityLogSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string().uuid(),
  user_id: z.string().uuid(),
  action: ActivityLogActionSchema,
  entity_type: z.string(), // 'sale', 'product', 'customer', 'user', etc.
  entity_id: z.string().optional(),
  before_value: z.any().optional(), // JSON snapshot before change
  after_value: z.any().optional(), // JSON snapshot after change
  details: z.string().optional(), // Human-readable summary
  ip_address: z.string().optional(),
  device_info: z.string().optional(),
  created_at: z.string().datetime(),
});
export type ActivityLog = z.infer<typeof ActivityLogSchema>;

// --- Phase 1: Tax Configuration Schemas ---

export const TaxRuleSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  name: z.string().min(1),
  rate: z.number().min(0).max(100), // Percentage (e.g., 20 = 20%)
  type: z.enum(['inclusive', 'exclusive']),
  applies_to: z.enum(['all', 'category', 'product']),
  category_id: z.string().optional(),
  product_id: z.string().optional(),
  is_default: z.boolean().default(false),
  is_active: z.boolean().default(true),
  priority: z.number().default(0),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});
export type TaxRule = z.infer<typeof TaxRuleSchema>;

// --- Phase 1: Returns & Exchanges Schemas ---

export const ReturnReasonSchema = z.enum([
  'defective', 'wrong_item', 'not_as_described', 'changed_mind',
  'damaged_in_transit', 'duplicate_order', 'other'
]);
export type ReturnReason = z.infer<typeof ReturnReasonSchema>;

export const ReturnStatusSchema = z.enum([
  'pending', 'approved', 'completed', 'rejected', 'cancelled'
]);
export type ReturnStatus = z.infer<typeof ReturnStatusSchema>;

export const ReturnSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  location_id: z.string().optional(),
  original_sale_id: z.string(),
  user_id: z.string(),
  return_number: z.string(),
  status: ReturnStatusSchema,
  reason: ReturnReasonSchema,
  notes: z.string().optional(),
  subtotal: z.number(),
  tax_amount: z.number(),
  total_refund: z.number(),
  refund_method: z.enum(['cash', 'card', 'store_credit', 'gift_card', 'on_account', 'original_method']),
  approved_by: z.string().optional(),
  created_at: z.string().optional(),
  completed_at: z.string().optional(),
});
export type Return = z.infer<typeof ReturnSchema>;

export const ReturnItemSchema = z.object({
  id: z.string().uuid(),
  return_id: z.string(),
  original_sale_item_id: z.string(),
  product_id: z.string(),
  product_name: z.string(),
  quantity_returned: z.number().int().min(1),
  unit_price: z.number(),
  tax_amount: z.number(),
  subtotal: z.number(),
  restock: z.boolean().default(true),
  condition: z.enum(['resellable', 'damaged', 'defective']).default('resellable'),
});
export type ReturnItem = z.infer<typeof ReturnItemSchema>;

// --- Phase 1: Cash Management Schemas ---

export const CashSessionStatusSchema = z.enum(['open', 'closed', 'reconciled']);
export type CashSessionStatus = z.infer<typeof CashSessionStatusSchema>;

export const CashSessionSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  location_id: z.string().optional(),
  user_id: z.string(),
  opening_amount: z.number(),
  closing_amount: z.number().optional(),
  expected_amount: z.number().optional(),
  discrepancy: z.number().optional(),
  status: CashSessionStatusSchema,
  opened_at: z.string(),
  closed_at: z.string().optional(),
  reconciled_by: z.string().optional(),
  notes: z.string().optional(),
});
export type CashSession = z.infer<typeof CashSessionSchema>;

export const CashMovementTypeSchema = z.enum([
  'sale', 'refund', 'payout', 'drop', 'float', 'adjustment'
]);
export type CashMovementType = z.infer<typeof CashMovementTypeSchema>;

export const CashMovementSchema = z.object({
  id: z.string().uuid(),
  session_id: z.string(),
  type: CashMovementTypeSchema,
  amount: z.number(),
  reference_id: z.string().optional(),
  reason: z.string().optional(),
  user_id: z.string(),
  created_at: z.string(),
});
export type CashMovement = z.infer<typeof CashMovementSchema>;

// --- Phase 1: Setup/Onboarding Schema ---

export const SetupStatusSchema = z.enum(['not_started', 'in_progress', 'completed']);
export type SetupStatus = z.infer<typeof SetupStatusSchema>;

export const WorkspaceSettingsSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  setup_completed: z.boolean().default(false),
  business_name: z.string().optional(),
  business_type: z.string().optional(),
  address: z.string().optional(),
  phone: z.string().optional(),
  vat_number: z.string().optional(),
  default_currency: z.string().default('BGN'),
  default_tax_rate: z.number().default(20),
  default_tax_type: z.enum(['inclusive', 'exclusive']).default('exclusive'),
  receipt_header: z.string().optional(),
  receipt_footer: z.string().optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});
export type WorkspaceSettings = z.infer<typeof WorkspaceSettingsSchema>;

// --- Phase 2: Product Variants ---

export const ProductVariantSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  product_id: z.string(),
  sku: z.string().optional(),
  barcode: z.string().optional(),
  name: z.string().min(1), // e.g., "Red / XL"
  attributes: z.record(z.string()), // { color: 'Red', size: 'XL' }
  cost_price: z.number().min(0),
  sale_price: z.number().min(0),
  stock_quantity: z.number().default(0),
  min_stock_level: z.number().default(5),
  is_active: z.boolean().default(true),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});
export type ProductVariant = z.infer<typeof ProductVariantSchema>;

export const VariantAttributeSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  product_id: z.string(),
  attribute_name: z.string().min(1), // e.g., 'color', 'size'
  attribute_values: z.array(z.string()), // e.g., ['Red', 'Blue', 'Green']
  display_order: z.number().default(0),
});
export type VariantAttribute = z.infer<typeof VariantAttributeSchema>;

// --- Phase 2: Customer Debt/Credit Accounts ---

export const DebtAccountStatusSchema = z.enum(['active', 'suspended', 'closed']);
export type DebtAccountStatus = z.infer<typeof DebtAccountStatusSchema>;

export const CustomerDebtAccountSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  customer_id: z.string(),
  credit_limit: z.number().default(0),
  current_balance: z.number().default(0), // positive = owes money
  is_active: z.boolean().default(true),
  status: DebtAccountStatusSchema.default('active'),
  last_transaction_at: z.string().optional(),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});
export type CustomerDebtAccount = z.infer<typeof CustomerDebtAccountSchema>;

export const DebtTransactionTypeSchema = z.enum(['charge', 'payment', 'credit_note', 'interest', 'adjustment']);
export type DebtTransactionType = z.infer<typeof DebtTransactionTypeSchema>;

export const DebtTransactionSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  account_id: z.string(),
  customer_id: z.string(),
  type: DebtTransactionTypeSchema,
  amount: z.number(), // positive = increases debt, negative = reduces
  balance_after: z.number(),
  reference_id: z.string().optional(), // sale_id or return_id
  reference_type: z.string().optional(), // 'sale', 'return', 'manual'
  notes: z.string().optional(),
  created_by: z.string(),
  created_at: z.string().optional(),
});
export type DebtTransaction = z.infer<typeof DebtTransactionSchema>;

// --- Phase 2: Stock Reconciliation ---

export const ReconciliationStatusSchema = z.enum(['in_progress', 'completed', 'cancelled']);
export type ReconciliationStatus = z.infer<typeof ReconciliationStatusSchema>;

export const StockReconciliationSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  location_id: z.string().optional(),
  started_by: z.string(),
  status: ReconciliationStatusSchema,
  total_products: z.number().default(0),
  counted_products: z.number().default(0),
  total_variance: z.number().default(0),
  total_variance_value: z.number().default(0),
  notes: z.string().optional(),
  started_at: z.string(),
  completed_at: z.string().optional(),
  completed_by: z.string().optional(),
});
export type StockReconciliation = z.infer<typeof StockReconciliationSchema>;

export const ReconciliationCountSchema = z.object({
  id: z.string().uuid(),
  reconciliation_id: z.string(),
  product_id: z.string(),
  product_name: z.string(),
  system_quantity: z.number(),
  counted_quantity: z.number().default(0),
  variance: z.number().default(0),
  variance_value: z.number().default(0),
  cost_price: z.number().default(0),
  counted_at: z.string().optional(),
  counted_by: z.string().optional(),
});
export type ReconciliationCount = z.infer<typeof ReconciliationCountSchema>;

export const StockAdjustmentSchema2 = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  location_id: z.string().optional(),
  product_id: z.string(),
  reconciliation_id: z.string().optional(),
  quantity_change: z.number(),
  reason: z.string(),
  notes: z.string().optional(),
  adjusted_by: z.string(),
  created_at: z.string().optional(),
});
export type StockAdjustment = z.infer<typeof StockAdjustmentSchema2>;

// --- Phase 2: Batch/Lot Tracking ---

export const ProductBatchSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  product_id: z.string(),
  location_id: z.string().optional(),
  batch_number: z.string().optional(),
  lot_number: z.string().optional(),
  quantity: z.number().default(0),
  cost: z.number().default(0),
  expiry_date: z.string().optional(),
  received_at: z.string(),
  is_expired: z.boolean().default(false),
  is_depleted: z.boolean().default(false),
  supplier_id: z.string().optional(),
  notes: z.string().optional(),
  created_at: z.string().optional(),
});
export type ProductBatch = z.infer<typeof ProductBatchSchema>;

export const BatchTransactionTypeSchema = z.enum(['receive', 'sell', 'return', 'adjust', 'expire', 'waste']);
export type BatchTransactionType = z.infer<typeof BatchTransactionTypeSchema>;

export const BatchTransactionSchema = z.object({
  id: z.string().uuid(),
  batch_id: z.string(),
  type: BatchTransactionTypeSchema,
  quantity: z.number(),
  balance_after: z.number(),
  reference_id: z.string().optional(),
  created_at: z.string().optional(),
});
export type BatchTransaction = z.infer<typeof BatchTransactionSchema>;

// --- Phase 2: Commission Tracking ---

export const CommissionTypeSchema = z.enum(['percentage', 'fixed', 'per_unit']);
export type CommissionType = z.infer<typeof CommissionTypeSchema>;

export const CommissionRateSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  user_id: z.string(),
  type: CommissionTypeSchema,
  rate: z.number().min(0),
  product_id: z.string().optional(),
  category_id: z.string().optional(),
  is_active: z.boolean().default(true),
  created_at: z.string().optional(),
  updated_at: z.string().optional(),
});
export type CommissionRate = z.infer<typeof CommissionRateSchema>;

export const CommissionEarnedSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  user_id: z.string(),
  sale_id: z.string(),
  sale_item_id: z.string().optional(),
  product_id: z.string().optional(),
  amount: z.number(),
  rate_type: CommissionTypeSchema,
  rate_value: z.number(),
  status: z.enum(['pending', 'approved', 'paid', 'cancelled']).default('pending'),
  created_at: z.string().optional(),
});
export type CommissionEarned = z.infer<typeof CommissionEarnedSchema>;

export const CommissionPayoutSchema = z.object({
  id: z.string().uuid(),
  workspace_id: z.string(),
  user_id: z.string(),
  amount: z.number(),
  period_start: z.string(),
  period_end: z.string(),
  status: z.enum(['pending', 'paid']).default('pending'),
  paid_at: z.string().optional(),
  notes: z.string().optional(),
  created_at: z.string().optional(),
});
export type CommissionPayout = z.infer<typeof CommissionPayoutSchema>;

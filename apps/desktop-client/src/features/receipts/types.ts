export interface ReceiptComponent {
  id: string;
  type: 'text' | 'logo' | 'field' | 'items' | 'totals' | 'payments' | 'divider' | 'barcode' | 'qrcode' | 'spacer';
  /** Text of a text part, or the picture (a data URL) of a logo */
  content?: string;
  field?: ReceiptField;
  alignment?: 'left' | 'center' | 'right';
  fontSize?: 'small' | 'normal' | 'large' | 'xlarge';
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  height?: number; // For spacers
  showIf?: ReceiptCondition;
}

export interface ReceiptTemplate {
  id: string;
  name: string;
  description?: string;
  paperWidth: '58mm' | '80mm';
  components: ReceiptComponent[];
  isDefault?: boolean;
  language?: string;
  createdAt: string;
  updatedAt: string;
}

/** Values a field part can show, grouped as the designer lists them */
export const FIELD_GROUPS = {
  shop: ['store_name', 'receipt_header', 'store_address', 'store_phone', 'vat_number', 'receipt_footer'],
  sale: ['receipt_number', 'date', 'time', 'date_time', 'cashier'],
  customer: ['customer_name', 'customer_phone', 'customer_email', 'loyalty_points', 'customer_tier'],
  money: ['subtotal', 'discount_total', 'tax_total', 'total', 'payment_method', 'amount_tendered', 'change', 'promo_message'],
} as const;

export type ReceiptField = (typeof FIELD_GROUPS)[keyof typeof FIELD_GROUPS][number];

export const CONDITIONS = ['has_customer', 'has_discount', 'has_promo', 'is_cash', 'is_card'] as const;
export type ReceiptCondition = (typeof CONDITIONS)[number];

export const PART_TYPES = ['text', 'field', 'logo', 'items', 'totals', 'payments', 'divider', 'spacer', 'barcode', 'qrcode'] as const;

export interface ZReportData {
  reportNumber: string;
  date: string;
  shiftStart: string;
  shiftEnd: string;
  cashier: string;
  location: string;

  // Sales summary
  totalSales: number;
  transactionCount: number;
  itemsSold: number;
  averageTransaction: number;

  // By payment method
  cashSales: number;
  cardSales: number;
  giftCardSales: number;
  storeCreditSales: number;

  // Refunds and voids
  refundsCount: number;
  refundsTotal: number;
  voidsCount: number;
  voidsTotal: number;

  // Cash drawer
  openingCash: number;
  expectedCash: number;
  actualCash: number;
  difference: number;

  // Tax breakdown
  taxableAmount: number;
  vatAmount: number;
  vatRate: number;

  // Top products
  topProducts: {
    name: string;
    quantity: number;
    revenue: number;
  }[];
}

const part = (id: string, type: ReceiptComponent['type'], rest: Partial<ReceiptComponent> = {}): ReceiptComponent =>
  ({ id, type, alignment: 'left', fontSize: 'normal', ...rest });
const centered = (id: string, field: ReceiptField, rest: Partial<ReceiptComponent> = {}) =>
  part(id, 'field', { field, alignment: 'center', fontSize: 'small', ...rest });

export const DEFAULT_RECEIPT_TEMPLATE: ReceiptTemplate = {
  id: 'default',
  name: 'Default Receipt',
  paperWidth: '80mm',
  components: [
    part('1', 'logo', { alignment: 'center' }),
    centered('2', 'store_name', { fontSize: 'xlarge', bold: true }),
    centered('3', 'receipt_header'),
    centered('4', 'store_address'),
    centered('5', 'store_phone'),
    centered('6', 'vat_number'),
    part('7', 'divider'),
    part('8', 'field', { field: 'receipt_number', fontSize: 'small' }),
    part('9', 'field', { field: 'date_time', fontSize: 'small' }),
    part('10', 'field', { field: 'cashier', fontSize: 'small' }),
    part('11', 'field', { field: 'customer_name', fontSize: 'small', showIf: 'has_customer' }),
    part('12', 'divider'),
    part('13', 'items'),
    part('14', 'divider'),
    part('15', 'totals'),
    part('16', 'divider'),
    part('17', 'payments'),
    part('18', 'spacer', { height: 10 }),
    centered('19', 'receipt_footer', { fontSize: 'normal' }),
    part('20', 'barcode', { alignment: 'center' }),
    centered('21', 'loyalty_points', { showIf: 'has_customer' }),
  ],
  isDefault: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
};

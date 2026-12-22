import {
  Activity, ArrowLeftRight, BarChart3, Boxes, Building2, ClipboardCheck, ClipboardList, Clock, FileText, Home, Layers, MapPin, Package,
  Percent, Receipt, Settings, Shield, ShoppingCart, Store, Tag, Tags, Timer, TrendingUp, Truck, UserCog, Users, Wallet, type LucideIcon,
} from 'lucide-react';

export interface NavItem {
  id: string;
  icon: LucideIcon;
  /** Key in locales/<language>/nav.json */
  label: string;
  /** Any one of these opens the screen. Empty means everyone who is signed in. */
  permissions?: string[];
}
export interface NavGroup {
  id: string;
  icon: LucideIcon;
  items: NavItem[];
}

/** Always visible at the top: what a cashier uses all day */
export const PINNED: NavItem[] = [
  { id: 'home', icon: Home, label: 'home' },
  { id: 'pos', icon: ShoppingCart, label: 'pos', permissions: ['pos.sell'] },
  { id: 'sales', icon: Receipt, label: 'sales', permissions: ['pos.sell', 'reports.view'] },
];

export const GROUPS: NavGroup[] = [
  {
    id: 'customers', icon: Users, items: [
      { id: 'customers', icon: Users, label: 'customers', permissions: ['customers.view'] },
      { id: 'layaway', icon: Clock, label: 'layaway', permissions: ['pos.sell'] },
      { id: 'customer-debt', icon: Wallet, label: 'customerDebt', permissions: ['customers.credit'] },
      { id: 'promotions', icon: Tag, label: 'promotions', permissions: ['inventory.edit'] },
    ],
  },
  {
    id: 'stock', icon: Package, items: [
      { id: 'inventory', icon: Package, label: 'inventory', permissions: ['inventory.view'] },
      { id: 'variants', icon: Layers, label: 'variants', permissions: ['inventory.edit'] },
      { id: 'batch-tracking', icon: Boxes, label: 'batches', permissions: ['inventory.view'] },
      { id: 'stock-reconciliation', icon: ClipboardCheck, label: 'stockCount', permissions: ['inventory.adjust'] },
      { id: 'label-printing', icon: Tags, label: 'labels', permissions: ['inventory.view'] },
    ],
  },
  {
    id: 'purchasing', icon: Truck, items: [
      { id: 'purchase-orders', icon: FileText, label: 'purchaseOrders', permissions: ['suppliers.orders'] },
      { id: 'suppliers', icon: Truck, label: 'suppliers', permissions: ['suppliers.view'] },
    ],
  },
  {
    id: 'reports', icon: BarChart3, items: [
      { id: 'z-report', icon: ClipboardList, label: 'zReport', permissions: ['reports.view'] },
      { id: 'analytics', icon: BarChart3, label: 'analytics', permissions: ['reports.analytics'] },
      { id: 'commission-report', icon: Percent, label: 'commissions', permissions: ['reports.analytics'] },
    ],
  },
  {
    id: 'locations', icon: Store, items: [
      { id: 'locations', icon: MapPin, label: 'locations', permissions: ['locations.view'] },
      { id: 'transfers', icon: ArrowLeftRight, label: 'transfers', permissions: ['locations.transfer'] },
      { id: 'multi-location-dashboard', icon: Building2, label: 'locationOverview', permissions: ['reports.analytics'] },
      { id: 'location-pl', icon: TrendingUp, label: 'locationProfit', permissions: ['reports.analytics'] },
    ],
  },
  {
    id: 'team', icon: UserCog, items: [
      { id: 'time-clock', icon: Timer, label: 'timeClock' },
      { id: 'users', icon: UserCog, label: 'users', permissions: ['settings.users', 'employees.manage'] },
      { id: 'roles', icon: Shield, label: 'roles', permissions: ['settings.roles'] },
      { id: 'activity-log', icon: Activity, label: 'activityLog', permissions: ['settings.users', 'reports.view'] },
    ],
  },
  {
    id: 'settings', icon: Settings, items: [
      { id: 'settings', icon: Settings, label: 'settings' },
      { id: 'receipt-designer', icon: Receipt, label: 'receiptDesigner', permissions: ['settings.general'] },
    ],
  },
];

export const ALL_ITEMS: NavItem[] = [...PINNED, ...GROUPS.flatMap((g) => g.items)];
export const findItem = (id: string) => ALL_ITEMS.find((i) => i.id === id);
export const canOpen = (item: NavItem, hasPermission: (key: string) => boolean) =>
  !item.permissions?.length || item.permissions.some(hasPermission);

/**
 * What a screen opens with, for links that name a task. Understood params:
 * sales {id}, customers {id} or {new: '1'}, layaway {id} or {new: '1'}, inventory {filter: 'low'},
 * {id}, {new: '1'} or {adjust: productId}, purchase-orders {id} or {new: '1'}, pos {giftCard: '1'}
 * or {shift: '1'}, customer-debt {id}, settings {section: 'business' | 'printer'}, variants {id},
 * label-printing {id}, suppliers {id}. `new` also takes supplier (purchase-orders) or customer (layaway).
 */
export type ScreenParams = Record<string, string>;
export interface ScreenProps {
  /** Opens another screen by its id */
  onNavigate: (tab: string, params?: ScreenParams) => void;
  params?: ScreenParams;
}

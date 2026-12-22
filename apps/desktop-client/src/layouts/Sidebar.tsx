import React, { useState } from 'react';
import { LayoutDashboard, ShoppingCart, Package, Settings, LogOut, Sun, Moon, Tag, BarChart3, Truck, FileText, Clock, MapPin, ArrowLeftRight, Building2, TrendingUp, Menu, ChevronLeft, Users, Shield, Timer, History, Receipt, ClipboardList, Tags, Layers, Wallet, ClipboardCheck, Boxes, Percent, type LucideIcon } from 'lucide-react';
import clsx from 'clsx';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from '@pulse/core-logic';

interface NavItem { id: string; icon: LucideIcon; label: string; }
interface NavGroup { label: string; items: NavItem[]; }

interface SidebarProps {
  activeTab: string;
  onTabChange: (tab: string) => void;
  theme: 'light' | 'dark';
  onThemeToggle: () => void;
  onLogout: () => void;
}

export const Sidebar: React.FC<SidebarProps> = ({ activeTab, onTabChange, theme, onThemeToggle, onLogout }) => {
  const { t } = useTranslation();
  const [isExpanded, setIsExpanded] = useState(false);
  const { hasPermission, isAuthenticated } = useAuthStore();

  // Check permissions for showing menu items
  const canAccessAdmin = isAuthenticated && hasPermission('settings.users');
  const canAccessRoles = isAuthenticated && hasPermission('settings.roles');
  const canAccessReports = isAuthenticated && hasPermission('reports.view');

  const navGroups: NavGroup[] = [
    {
      label: t('sidebar.group.main', 'MAIN'),
      items: [
        { id: 'home', icon: LayoutDashboard, label: t('sidebar.home', 'Home') },
        { id: 'pos', icon: ShoppingCart, label: t('sidebar.pos') },
      ],
    },
    {
      label: t('sidebar.group.catalog', 'CATALOG'),
      items: [
        { id: 'inventory', icon: Package, label: t('sidebar.inventory') },
        { id: 'variants', icon: Layers, label: t('sidebar.variants', 'Product Variants') },
        { id: 'batch-tracking', icon: Boxes, label: t('sidebar.batchTracking', 'Batch Tracking') },
        { id: 'stock-reconciliation', icon: ClipboardCheck, label: t('sidebar.stockReconciliation', 'Reconciliation') },
        { id: 'promotions', icon: Tag, label: t('sidebar.promotions') },
      ],
    },
    {
      label: t('sidebar.group.procurement', 'PROCUREMENT'),
      items: [
        { id: 'suppliers', icon: Truck, label: t('sidebar.suppliers', 'Suppliers') },
        { id: 'purchase-orders', icon: FileText, label: t('sidebar.purchaseOrders', 'Purchase Orders') },
      ],
    },
    {
      label: t('sidebar.group.sales', 'SALES'),
      items: [
        { id: 'layaway', icon: Clock, label: t('sidebar.layaway', 'Layaway') },
        { id: 'customer-debt', icon: Wallet, label: t('sidebar.customerDebt', 'Customer Debt') },
      ],
    },
    {
      label: t('sidebar.group.reports', 'REPORTS'),
      items: [
        { id: 'analytics', icon: BarChart3, label: t('sidebar.analytics') },
        { id: 'z-report', icon: ClipboardList, label: t('sidebar.zReport', 'Z-Report') },
        { id: 'receipt-designer', icon: Receipt, label: t('sidebar.receiptDesigner', 'Receipt Designer') },
        { id: 'label-printing', icon: Tags, label: t('sidebar.labelPrinting', 'Label Printing') },
        { id: 'location-pl', icon: TrendingUp, label: t('sidebar.locationPL', 'P&L Report') },
        { id: 'commission-report', icon: Percent, label: t('sidebar.commissionReport', 'Commissions') },
      ],
    },
    {
      label: t('sidebar.group.locations', 'LOCATIONS'),
      items: [
        { id: 'locations', icon: MapPin, label: t('sidebar.locations', 'Locations') },
        { id: 'transfers', icon: ArrowLeftRight, label: t('sidebar.transfers', 'Transfers') },
        { id: 'multi-location-dashboard', icon: Building2, label: t('sidebar.multiLocationDashboard', 'Multi-Location') },
      ],
    },
    {
      label: t('sidebar.group.team', 'TEAM'),
      items: [
        { id: 'time-clock', icon: Timer, label: t('sidebar.timeClock', 'Time Clock') },
        ...(canAccessAdmin ? [{ id: 'users', icon: Users, label: t('sidebar.users', 'Users') }] : []),
        ...(canAccessRoles ? [{ id: 'roles', icon: Shield, label: t('sidebar.roles', 'Roles') }] : []),
        ...((canAccessAdmin || canAccessReports) ? [{ id: 'activity-log', icon: History, label: t('sidebar.activityLog', 'Activity Log') }] : []),
      ],
    },
    {
      label: t('sidebar.group.system', 'SYSTEM'),
      items: [
        { id: 'settings', icon: Settings, label: t('sidebar.settings') },
      ],
    },
  ];

  return (
    <div 
      className={clsx(
        "h-screen flex flex-col py-2 bg-white border-r border-gray-200 dark:bg-zinc-800 dark:border-zinc-700 transition-all duration-200",
        isExpanded ? "w-56" : "w-16"
      )}
    >
      <div className="flex items-center justify-between px-3 mb-2">
        <div className={clsx("flex items-center gap-2 overflow-hidden transition-all duration-200", isExpanded ? "w-auto opacity-100" : "w-0 opacity-0")}>
          <div className="w-7 h-7 bg-blue-600 rounded-lg flex-shrink-0" />
          <span className="font-bold text-base text-gray-800 dark:text-white whitespace-nowrap">Pulse</span>
        </div>
        <button 
          onClick={() => setIsExpanded(!isExpanded)}
          aria-label={isExpanded ? 'Collapse sidebar' : 'Expand sidebar'}
          className={clsx(
            "p-1.5 rounded-lg hover:bg-gray-100 dark:hover:bg-zinc-700 text-gray-500 dark:text-gray-400 transition-colors",
            !isExpanded && "mx-auto"
          )}
        >
          {isExpanded ? <ChevronLeft size={18} /> : <Menu size={20} />}
        </button>
      </div>

      <div className="flex-1 overflow-y-auto overflow-x-hidden px-2 scrollbar-thin">
        <nav className="flex flex-col w-full">
          {navGroups.map((group, groupIndex) => (
            group.items.length > 0 && (
              <div key={group.label}>
                {isExpanded ? (
                  <div className={clsx("px-3 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-zinc-500", groupIndex > 0 && "mt-3")}>
                    {group.label}
                  </div>
                ) : (
                  groupIndex > 0 && <div className="h-px bg-gray-200 dark:bg-zinc-700 mx-2 my-1" />
                )}
                <div className="flex flex-col gap-0.5">
                  {group.items.map((item) => (
                    <button
                      key={item.id}
                      onClick={() => onTabChange(item.id)}
                      aria-label={item.label}
                      className={clsx(
                        "p-2 rounded-lg flex items-center transition-colors group relative",
                        activeTab === item.id
                          ? "bg-blue-50 text-blue-600 dark:bg-blue-900/30 dark:text-blue-400"
                          : "text-gray-500 hover:bg-gray-100 hover:text-gray-700 dark:text-gray-400 dark:hover:bg-zinc-700 dark:hover:text-gray-200",
                        !isExpanded && "justify-center"
                      )}
                      title={!isExpanded ? item.label : undefined}
                    >
                      <item.icon size={18} className={clsx("flex-shrink-0", activeTab === item.id && "text-blue-600 dark:text-blue-400")} />
                      <span 
                        className={clsx(
                          "ml-2.5 font-medium text-sm whitespace-nowrap transition-all duration-200 overflow-hidden",
                          isExpanded ? "w-auto opacity-100" : "w-0 opacity-0"
                        )}
                      >
                        {item.label}
                      </span>
                      
                      {/* Tooltip for collapsed state */}
                      {!isExpanded && (
                        <div className="absolute left-full ml-2 px-2 py-1 bg-gray-800 text-white text-xs rounded opacity-0 group-hover:opacity-100 pointer-events-none whitespace-nowrap z-50 transition-opacity">
                          {item.label}
                        </div>
                      )}
                    </button>
                  ))}
                </div>
              </div>
            )
          ))}
        </nav>
      </div>

      <div className="px-2 mt-2 pt-2 border-t border-gray-200 dark:border-zinc-700 flex flex-col gap-0.5">
        {/* Theme Toggle Button */}
        <button 
          onClick={onThemeToggle}
          aria-label={theme === 'light' ? 'Switch to dark mode' : 'Switch to light mode'}
          className={clsx(
            "p-2 text-gray-500 hover:text-blue-600 dark:text-gray-400 dark:hover:text-blue-400 hover:bg-gray-100 dark:hover:bg-zinc-700 rounded-lg transition-colors flex items-center",
            !isExpanded && "justify-center"
          )}
          title={!isExpanded ? t('sidebar.toggleTheme') : undefined}
        >
          {theme === 'light' ? <Moon size={18} /> : <Sun size={18} />}
          <span 
            className={clsx(
              "ml-2.5 font-medium text-sm whitespace-nowrap transition-all duration-200 overflow-hidden",
              isExpanded ? "w-auto opacity-100" : "w-0 opacity-0"
            )}
          >
            {theme === 'light' ? 'Dark Mode' : 'Light Mode'}
          </span>
        </button>

        <button 
          onClick={onLogout}
          aria-label="Logout"
          className={clsx(
            "p-2 text-gray-400 hover:text-red-500 dark:text-gray-500 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-zinc-700 rounded-lg transition-colors flex items-center",
            !isExpanded && "justify-center"
          )}
          title={!isExpanded ? t('sidebar.logout') : undefined}
        >
          <LogOut size={18} />
          <span 
            className={clsx(
              "ml-2.5 font-medium text-sm whitespace-nowrap transition-all duration-200 overflow-hidden",
              isExpanded ? "w-auto opacity-100" : "w-0 opacity-0"
            )}
          >
            {t('sidebar.logout')}
          </span>
        </button>
      </div>
    </div>
  );
};

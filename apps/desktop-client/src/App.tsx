import { useCallback, useEffect, useState } from 'react';
import { ShieldX } from 'lucide-react';
import { Toaster } from 'sonner';
import { useTranslation } from 'react-i18next';
import { useAuthStore, useSettingsStore, BatchService, LegacyImportService, SetupService, DEFAULT_WORKSPACE_ID } from '@pulse/core-logic';
import { Sidebar } from './layouts/Sidebar';
import { ScreenSwitcher } from './layouts/ScreenSwitcher';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ConfirmHost, EmptyState, isModalOpen } from './components/ui';
import { canOpen, findItem, type ScreenParams, type ScreenProps } from './lib/navigation';
import { mayLeave } from './lib/unsaved';
import { sendNotification } from './utils/notifications';
import { POSScreen } from './features/pos/POSScreen';
import { SalesHistoryScreen } from './features/sales/SalesHistoryScreen';
import { InventoryGrid } from './features/inventory/InventoryGrid';
import { VariantMatrixScreen } from './features/inventory/VariantMatrixScreen';
import { StockReconciliationScreen } from './features/inventory/StockReconciliationScreen';
import { BatchTrackingScreen } from './features/inventory/BatchTrackingScreen';
import { SettingsScreen } from './features/settings/SettingsScreen';
import { QuickActionsDashboard } from './features/dashboard/QuickActionsDashboard';
import { PromotionsScreen } from './features/promotions/PromotionsScreen';
import { AnalyticsScreen } from './features/analytics/AnalyticsScreen';
import { SupplierManagementScreen } from './features/suppliers';
import { PurchaseOrderScreen } from './features/purchase-orders';
import { LayawayScreen } from './features/layaway/LayawayScreen';
import { LocationManagementScreen } from './features/locations/LocationManagementScreen';
import { StockTransferScreen } from './features/locations/StockTransferScreen';
import { MultiLocationDashboard } from './features/locations/MultiLocationDashboard';
import { LocationProfitLossReport } from './features/locations/LocationProfitLossReport';
import { UserManagementScreen } from './features/employees/UserManagementScreen';
import { RoleManagementScreen } from './features/employees/RoleManagementScreen';
import { TimeClockScreen } from './features/employees/TimeClockScreen';
import { ActivityLogViewer } from './features/employees/ActivityLogViewer';
import { AutoLock } from './features/auth/AutoLock';
import { LoginScreen } from './features/auth/LoginScreen';
import { ReceiptDesignerScreen, ZReportScreen, LabelPrintingScreen } from './features/receipts';
import { CustomersScreen } from './features/customers/CustomersScreen';
import { CustomerDebtScreen } from './features/customers/CustomerDebtScreen';
import { CommissionReport } from './features/reports/CommissionReport';
import { CustomerDisplayScreen } from './features/customer-display/CustomerDisplayScreen';
import { SetupWizard } from './features/setup/SetupWizard';


const SCREENS: Partial<Record<string, (props: ScreenProps) => React.ReactNode>> = {
  home: QuickActionsDashboard,
  pos: POSScreen,
  sales: SalesHistoryScreen,
  customers: CustomersScreen,
  layaway: LayawayScreen,
  'customer-debt': CustomerDebtScreen,
  promotions: PromotionsScreen,
  inventory: InventoryGrid,
  variants: VariantMatrixScreen,
  'batch-tracking': BatchTrackingScreen,
  'stock-reconciliation': StockReconciliationScreen,
  'label-printing': LabelPrintingScreen,
  'purchase-orders': PurchaseOrderScreen,
  suppliers: SupplierManagementScreen,
  'z-report': ZReportScreen,
  analytics: AnalyticsScreen,
  'commission-report': CommissionReport,
  locations: LocationManagementScreen,
  transfers: StockTransferScreen,
  'multi-location-dashboard': MultiLocationDashboard,
  'location-pl': LocationProfitLossReport,
  'time-clock': TimeClockScreen,
  users: UserManagementScreen,
  roles: RoleManagementScreen,
  'activity-log': ActivityLogViewer,
  settings: SettingsScreen,
  'receipt-designer': ReceiptDesignerScreen,
};

function App() {
  const { t, i18n } = useTranslation();
  const { isAuthenticated, logout, hasPermission } = useAuthStore();
  const { theme, language, workspaceId, updateSettings } = useSettingsStore();
  const [{ tab: activeTab, params, visit }, setPlace] = useState<{ tab: string; params?: ScreenParams; visit: number }>({ tab: 'home', visit: 0 });
  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [setupComplete, setSetupComplete] = useState<boolean | null>(null);
  const isCustomerDisplay = new URLSearchParams(window.location.search).get('mode') === 'customer-display';

  // Bring products and customers over from the old second database, then check setup
  useEffect(() => {
    if (isCustomerDisplay) return;
    LegacyImportService.importFromRxDb()
      .catch(e => {
        console.error('Import of old data failed:', e);
        sendNotification({
          title: t('notifications.importFailed', 'Old data was not imported'),
          message: t('notifications.importFailedMessage', 'Your old products are untouched. Restart the app to try again.'),
          type: 'error',
          category: 'general'
        });
      })
      .then(() => SetupService.isSetupComplete())
      .then(setSetupComplete)
      .catch(e => console.error('Setup check failed:', e));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Listen for sync errors
  useEffect(() => {
    const handleSyncError = (_event: Event) => {
      sendNotification({
        title: t('notifications.syncFailed', 'Sync Failed'),
        message: t('notifications.syncFailedMessage', 'Failed to sync with server. Check your connection.'),
        type: 'error',
        category: 'failedSync'
      });
    };

    window.addEventListener('sync-error', handleSyncError);
    return () => window.removeEventListener('sync-error', handleSyncError);
  }, [t]);

  useEffect(() => {
    if (language && language !== i18n.language) void i18n.changeLanguage(language);
  }, [language, i18n]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
  }, [theme]);

  useEffect(() => {
    if (!isAuthenticated) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !isModalOpen()) {
        e.preventDefault();
        setSwitcherOpen(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isAuthenticated]);

  // Signing out can also come from the lock or a deactivated account
  useEffect(() => {
    if (!isAuthenticated) setPlace({ tab: 'home', visit: 0 });
  }, [isAuthenticated]);

  // Batches past their date must stop being sold, also on a till that never restarts
  useEffect(() => {
    if (!isAuthenticated) return;
    const mark = () => BatchService.markExpiredBatches(workspaceId).catch((e) => console.error('Expired batches were not marked:', e));
    void mark();
    const timer = setInterval(mark, 60 * 60_000);
    return () => clearInterval(timer);
  }, [isAuthenticated, workspaceId]);

  const toggleTheme = () => updateSettings({ theme: theme === 'light' ? 'dark' : 'light' });

  /** Opens a screen. Unsaved work on the current one is only left behind after a yes. */
  const navigate = useCallback(async (tab: string, nextParams?: ScreenParams) => {
    if (!(await mayLeave())) return;
    setPlace((place) => ({ tab, params: nextParams, visit: place.visit + 1 }));
  }, []);

  // The next person must not land on the last person's screen
  const signOut = useCallback(async () => {
    if (!(await mayLeave())) return;
    logout();
    setPlace({ tab: 'home', visit: 0 });
  }, [logout]);

  if (isCustomerDisplay) return <CustomerDisplayScreen />;

  const overlays = (
    <>
      <Toaster position="bottom-left" richColors theme={theme} />
      <ConfirmHost />
      <AutoLock />
    </>
  );

  if (setupComplete === null) {
    return <div className="flex h-screen items-center justify-center text-sm text-ink-muted" role="status">{t('loading', { ns: 'nav' })}</div>;
  }
  if (!setupComplete) {
    return <>{overlays}<SetupWizard workspaceId={DEFAULT_WORKSPACE_ID} onComplete={() => setSetupComplete(true)} /></>;
  }
  if (!isAuthenticated) return <>{overlays}<LoginScreen /></>;

  const item = findItem(activeTab);
  const Screen = SCREENS[activeTab];

  return (
    <div className="flex h-screen overflow-hidden bg-canvas text-ink">
      {overlays}
      <Sidebar
        activeTab={activeTab}
        onTabChange={navigate}
        theme={theme}
        onThemeToggle={toggleTheme}
        onLogout={signOut}
        onSearch={() => setSwitcherOpen(true)}
      />
      <main className="min-w-0 flex-1 overflow-hidden">
        <ErrorBoundary key={`${activeTab}-${visit}`}>
          {Screen && item && canOpen(item, hasPermission) ? (
            <Screen onNavigate={navigate} params={params} />
          ) : (
            <EmptyState className="h-full" icon={ShieldX} title={t('noAccess', { ns: 'nav' })} hint={t('noAccessHint', { ns: 'nav' })} />
          )}
        </ErrorBoundary>
      </main>
      <ScreenSwitcher open={switcherOpen} onClose={() => setSwitcherOpen(false)} onGo={navigate} />
    </div>
  );
}

export default App;

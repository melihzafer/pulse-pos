import { useState, useEffect } from 'react';
import { Sidebar } from './layouts/Sidebar';
import { POSScreen } from './features/pos/POSScreen';
import { InventoryGrid } from './features/inventory/InventoryGrid';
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
import { LoginScreen } from './features/auth/LoginScreen';
import { ReceiptDesignerScreen, ZReportScreen, LabelPrintingScreen } from './features/receipts';
import { VariantMatrixScreen } from './features/inventory/VariantMatrixScreen';
import { CustomerDebtScreen } from './features/customers/CustomerDebtScreen';
import { StockReconciliationScreen } from './features/inventory/StockReconciliationScreen';
import { BatchTrackingScreen } from './features/inventory/BatchTrackingScreen';
import { CommissionReport } from './features/reports/CommissionReport';
import { Toaster } from 'sonner';
import { CustomerDisplayScreen } from './features/customer-display/CustomerDisplayScreen';
import { useTranslation } from 'react-i18next';
import { ErrorBoundary } from './components/ErrorBoundary';
import { useAuthStore, LegacyImportService, SetupService, DEFAULT_WORKSPACE_ID } from '@pulse/core-logic';
import { sendNotification } from './utils/notifications';
import { SetupWizard } from './features/setup/SetupWizard';

function App() {
  const { t } = useTranslation();
  const { isAuthenticated, logout } = useAuthStore();
  const [activeTab, setActiveTab] = useState('home');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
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

  // Load theme from localStorage on mount
  useEffect(() => {
    const savedSettings = localStorage.getItem('pulse-settings');
    if (savedSettings) {
      try {
        const settings = JSON.parse(savedSettings);
        setTheme(settings.theme || 'light');
      } catch (e) {
        console.error('Failed to load theme:', e);
      }
    }
  }, []);

  // Apply theme to document
  useEffect(() => {
    if (theme === 'dark') {
      document.documentElement.classList.add('dark');
    } else {
      document.documentElement.classList.remove('dark');
    }
  }, [theme]);

  // Show setup wizard if setup is not complete
  if (!isCustomerDisplay && setupComplete === false) {
    return (
      <div className={theme === 'dark' ? 'dark' : ''}>
        <Toaster position="top-center" richColors />
        <SetupWizard
          workspaceId={DEFAULT_WORKSPACE_ID}
          onComplete={() => setSetupComplete(true)}
        />
      </div>
    );
  }

  // Loading setup state
  if (!isCustomerDisplay && setupComplete === null) {
    return (
      <div className="flex items-center justify-center h-screen bg-gray-50 dark:bg-zinc-900">
        <div className="text-gray-500 dark:text-gray-400">Checking setup...</div>
      </div>
    );
  }

  // If not customer display and not authenticated, show login
  if (!isCustomerDisplay && !isAuthenticated) {
    return (
      <div className={theme === 'dark' ? 'dark' : ''}>
        <Toaster position="top-center" richColors />
        <LoginScreen />
      </div>
    );
  }

  const toggleTheme = () => {
    const newTheme = theme === 'light' ? 'dark' : 'light';
    setTheme(newTheme);
    // Save to localStorage
    const savedSettings = localStorage.getItem('pulse-settings');
    const settings = savedSettings ? JSON.parse(savedSettings) : {};
    localStorage.setItem('pulse-settings', JSON.stringify({ ...settings, theme: newTheme }));
  };

  if (isCustomerDisplay) {
    return (
      <div className={theme === 'dark' ? 'dark' : ''}>
        <CustomerDisplayScreen />
      </div>
    );
  }

  return (
    <div className="flex h-screen bg-gray-50 text-gray-900 dark:bg-zinc-900 dark:text-gray-100 font-sans overflow-hidden">
      <Toaster position="top-center" richColors />
      <Sidebar 
        activeTab={activeTab} 
        onTabChange={setActiveTab} 
        theme={theme} 
        onThemeToggle={toggleTheme}
        onLogout={logout}
      />
      
      <main className="flex-1 flex flex-col min-w-0 overflow-hidden">
        <div className="flex-1 overflow-auto">
            {activeTab === 'home' && (
              <ErrorBoundary>
                <QuickActionsDashboard onNavigate={setActiveTab} />
              </ErrorBoundary>
            )}
            <ErrorBoundary>
              {activeTab === 'pos' && <POSScreen onNavigate={setActiveTab} />}
            </ErrorBoundary>
            {activeTab === 'inventory' && (
              <div className="p-4 h-full">
                <div className="bg-white dark:bg-zinc-800 border border-gray-200 dark:border-zinc-700 rounded-xl p-4 h-full overflow-hidden">
                  <InventoryGrid />
                </div>
              </div>
            )}
            {activeTab === 'analytics' && (
              <div className="h-full overflow-auto p-4">
                <AnalyticsScreen />
              </div>
            )}
            {activeTab === 'promotions' && <div className="p-4"><PromotionsScreen /></div>}
            {activeTab === 'suppliers' && <div className="p-4"><SupplierManagementScreen /></div>}
            {activeTab === 'purchase-orders' && <div className="p-4"><PurchaseOrderScreen /></div>}
            {activeTab === 'layaway' && <div className="p-4"><LayawayScreen /></div>}
            {activeTab === 'locations' && <div className="p-4"><LocationManagementScreen /></div>}
            {activeTab === 'transfers' && <div className="p-4"><StockTransferScreen /></div>}
            {activeTab === 'multi-location-dashboard' && <div className="p-4"><MultiLocationDashboard /></div>}
            {activeTab === 'location-pl' && <div className="p-4"><LocationProfitLossReport /></div>}
            {activeTab === 'time-clock' && <div className="p-4"><TimeClockScreen /></div>}
            {activeTab === 'users' && <div className="p-4"><UserManagementScreen /></div>}
            {activeTab === 'roles' && <div className="p-4"><RoleManagementScreen /></div>}
            {activeTab === 'activity-log' && <div className="p-4"><ActivityLogViewer /></div>}
            {activeTab === 'receipt-designer' && <div className="p-4"><ReceiptDesignerScreen /></div>}
            {activeTab === 'z-report' && <div className="p-4"><ZReportScreen /></div>}
            {activeTab === 'label-printing' && <div className="p-4"><LabelPrintingScreen /></div>}
            {activeTab === 'variants' && <div className="p-4"><VariantMatrixScreen /></div>}
            {activeTab === 'customer-debt' && <div className="p-4"><CustomerDebtScreen /></div>}
            {activeTab === 'stock-reconciliation' && <div className="p-4"><StockReconciliationScreen /></div>}
            {activeTab === 'batch-tracking' && <div className="p-4"><BatchTrackingScreen /></div>}
            {activeTab === 'commission-report' && <div className="p-4"><CommissionReport /></div>}
            {activeTab === 'settings' && <div className="p-4"><SettingsScreen /></div>}
        </div>
      </main>
    </div>
  );
}

export default App;

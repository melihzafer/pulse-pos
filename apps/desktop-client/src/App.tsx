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
import { useAuthStore, createDatabase, MyDatabase, SetupService } from '@pulse/core-logic';
import { sendNotification } from './utils/notifications';
import { seedDatabase } from './utils/seedData';
import { Provider } from 'rxdb-hooks';
import { SetupWizard } from './features/setup/SetupWizard';

const DEFAULT_WORKSPACE_ID = 'default-workspace';

function App() {
  const { t } = useTranslation();
  const { isAuthenticated, logout } = useAuthStore();
  const [activeTab, setActiveTab] = useState('home');
  const [theme, setTheme] = useState<'light' | 'dark'>('light');
  const [db, setDb] = useState<MyDatabase | null>(null);
  const [setupComplete, setSetupComplete] = useState<boolean | null>(null);
  const isCustomerDisplay = new URLSearchParams(window.location.search).get('mode') === 'customer-display';

  // Initialize DB
  useEffect(() => {
    createDatabase().then(d => setDb(d)).catch(e => console.error('RxDB init failed:', e));
  }, []);

  // Check setup state
  useEffect(() => {
    SetupService.isSetupComplete(DEFAULT_WORKSPACE_ID).then(complete => {
      setSetupComplete(complete);
    }).catch(e => console.error('Setup check failed:', e));
  }, []);

  // IMPORTANT: All hooks must be called before any conditional returns
  // Seed RxDB with sample products if empty (only when setup is complete)
  useEffect(() => {
    const checkAndSeedDatabase = async () => {
      if (!db || !setupComplete) return;
      try {
        const productCount = await db.products.count().exec();
        const customerCount = await db.customers.count().exec();
        
        console.log(`📊 Current state: ${productCount} products, ${customerCount} customers`);
        
        if (productCount === 0 || customerCount === 0) {
          console.log('🔄 Reloading database (schema update)...');
          await seedDatabase(db);
          console.log('✅ Sample data loaded!');
          
          sendNotification({
            title: 'Database Refreshed',
            message: 'Sample products and customers reloaded with latest schema!',
            type: 'success',
            category: 'general'
          });
        }
      } catch (error) {
        console.error('❌ Database seed error:', error);
      }
    };

    if (isAuthenticated && db) {
      checkAndSeedDatabase();
    }
  }, [isAuthenticated, db, setupComplete]);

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
      <div className="flex items-center justify-center h-screen bg-gray-50 dark:bg-slate-900">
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

  if (!db) return <div className="flex items-center justify-center h-screen">Initializing Database...</div>;

  if (isCustomerDisplay) {
    return (
      <Provider db={db}>
        <div className={theme === 'dark' ? 'dark' : ''}>
          <CustomerDisplayScreen />
        </div>
      </Provider>
    );
  }

  return (
    <Provider db={db}>
      <div className="flex h-screen bg-gray-50 text-gray-900 dark:bg-slate-900 dark:text-gray-100 font-sans overflow-hidden">
        <Toaster position="top-center" richColors />
        <Sidebar 
          activeTab={activeTab} 
          onTabChange={setActiveTab} 
          theme={theme} 
          onThemeToggle={toggleTheme}
          onLogout={logout}
        />
        
        <main className="flex-1 relative overflow-hidden">
          <div className="absolute inset-0 p-6 overflow-auto">
            <header className="mb-6">
              <div className="flex items-center justify-between mb-2">
                <h1 className="text-3xl font-bold bg-gradient-to-r from-gray-900 via-blue-900 to-cyan-900 dark:from-white dark:via-blue-100 dark:to-cyan-100 bg-clip-text text-transparent">{t(`sidebar.${activeTab}`)}</h1>
              </div>
          {/*     <p className="text-gray-600 dark:text-gray-400 text-sm">Pulse POS & Inventory Management</p> */}
            </header>

            <div className="h-[calc(100%-5rem)]">
              {activeTab === 'home' && (
                <ErrorBoundary>
                  <QuickActionsDashboard onNavigate={setActiveTab} />
                </ErrorBoundary>
              )}
              <ErrorBoundary>
                {activeTab === 'pos' && <POSScreen onNavigate={setActiveTab} />}
              </ErrorBoundary>
              {activeTab === 'inventory' && (
                <div className="glass-panel p-6 rounded-2xl h-full overflow-hidden">
                  <InventoryGrid />
                </div>
              )}
              {activeTab === 'analytics' && (
                <div className="h-full overflow-auto pb-6">
                  <AnalyticsScreen />
                </div>
              )}
              {activeTab === 'promotions' && <PromotionsScreen />}
              {activeTab === 'suppliers' && <SupplierManagementScreen />}
              {activeTab === 'purchase-orders' && <PurchaseOrderScreen />}
              {activeTab === 'layaway' && <LayawayScreen />}
              {activeTab === 'locations' && <LocationManagementScreen />}
              {activeTab === 'transfers' && <StockTransferScreen />}
              {activeTab === 'multi-location-dashboard' && <MultiLocationDashboard />}
              {activeTab === 'location-pl' && <LocationProfitLossReport />}
              {activeTab === 'time-clock' && <TimeClockScreen />}
              {activeTab === 'users' && <UserManagementScreen />}
              {activeTab === 'roles' && <RoleManagementScreen />}
              {activeTab === 'activity-log' && <ActivityLogViewer />}
              {activeTab === 'receipt-designer' && <ReceiptDesignerScreen />}
              {activeTab === 'z-report' && <ZReportScreen />}
              {activeTab === 'label-printing' && <LabelPrintingScreen />}
              {activeTab === 'variants' && <VariantMatrixScreen />}
              {activeTab === 'customer-debt' && <CustomerDebtScreen />}
              {activeTab === 'stock-reconciliation' && <StockReconciliationScreen />}
              {activeTab === 'batch-tracking' && <BatchTrackingScreen />}
              {activeTab === 'commission-report' && <CommissionReport />}
              {activeTab === 'settings' && <SettingsScreen />}
            </div>
          </div>
        </main>
      </div>
    </Provider>
  );
}

export default App;

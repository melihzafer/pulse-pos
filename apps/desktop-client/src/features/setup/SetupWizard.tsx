import { useState } from 'react';
import { SetupService } from '@pulse/core-logic';
import { toast } from 'sonner';

const MIN_PASSWORD_LENGTH = 10;

/** Empty when the account is fine. The PIN length matches what the login screen accepts. */
function checkAdmin({ username, password, pin }: AdminInfo): string {
  if (username.trim().length < 3) return 'Username must be at least 3 characters';
  if (password.length < MIN_PASSWORD_LENGTH) return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  if (pin.length < 4 || pin.length > 6) return 'PIN must be 4-6 digits';
  if (/^(\d)\1+$/.test(pin) || '0123456789'.includes(pin)) return 'Choose a PIN that is harder to guess';
  return '';
}

interface SetupWizardProps {
  workspaceId: string;
  onComplete: () => void;
}

type Step = 'welcome' | 'business' | 'admin' | 'tax' | 'completing';

interface BusinessInfo {
  businessName: string;
  currency: string;
}

interface AdminInfo {
  username: string;
  password: string;
  pin: string;
}

interface TaxInfo {
  taxRate: number;
  taxType: 'exclusive' | 'inclusive';
}

export function SetupWizard({ workspaceId, onComplete }: SetupWizardProps) {
  const [step, setStep] = useState<Step>('welcome');
  const [business, setBusiness] = useState<BusinessInfo>({
    businessName: '',
    currency: 'EUR',
  });
  const [admin, setAdmin] = useState<AdminInfo>({
    username: '',
    password: '',
    pin: '',
  });
  const [tax, setTax] = useState<TaxInfo>({
    taxRate: 20,
    taxType: 'exclusive',
  });
  const [demoData, setDemoData] = useState(false);
  const [quick, setQuick] = useState(false);
  const [error, setError] = useState('');

  /** Quick setup keeps the default business and tax values but still needs an owner account. */
  const start = (quickSetup: boolean) => {
    setError('');
    setQuick(quickSetup);
    setDemoData(quickSetup);
    setStep(quickSetup ? 'admin' : 'business');
  };

  const handleAdminNext = () => {
    const problem = checkAdmin(admin);
    setError(problem);
    if (problem) return;
    if (quick) handleFinish();
    else setStep('tax');
  };

  const handleFinish = async () => {
    setStep('completing');
    setError('');
    try {
      await SetupService.runSetup({
        workspaceId,
        businessName: business.businessName || 'My Business',
        defaultCurrency: business.currency,
        defaultTaxRate: tax.taxRate,
        defaultTaxType: tax.taxType,
        adminUsername: admin.username,
        adminPassword: admin.password,
        adminPin: admin.pin,
        seedDemoData: demoData,
      });
      toast.success('Setup complete! Sign in with your new account.');
      onComplete();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setStep(quick ? 'admin' : 'tax');
    }
  };

  return (
    <div className="min-h-screen bg-gradient-to-br from-blue-50 to-cyan-50 dark:from-slate-900 dark:to-slate-800 flex items-center justify-center p-6">
      <div className="w-full max-w-lg bg-white dark:bg-slate-800 rounded-2xl shadow-xl p-8">
        {/* Header */}
        <div className="text-center mb-8">
          <h1 className="text-3xl font-bold bg-gradient-to-r from-blue-600 to-cyan-600 bg-clip-text text-transparent">
            Pulse POS
          </h1>
          <p className="text-gray-500 dark:text-gray-400 mt-1">Setup Wizard</p>
        </div>

        {/* Progress */}
        {step !== 'welcome' && step !== 'completing' && (
          <div className="flex gap-2 mb-8">
            {(['business', 'admin', 'tax'] as const).map((s) => (
              <div
                key={s}
                className={`h-1.5 flex-1 rounded-full transition-colors ${
                  s === step ? 'bg-blue-500' :
                  (['business', 'admin', 'tax'].indexOf(s) < ['business', 'admin', 'tax'].indexOf(step))
                    ? 'bg-blue-300' : 'bg-gray-200 dark:bg-slate-600'
                }`}
              />
            ))}
          </div>
        )}

        {error && (
          <div className="mb-4 p-3 bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg text-red-700 dark:text-red-300 text-sm">
            {error}
          </div>
        )}

        {/* Welcome */}
        {step === 'welcome' && (
          <div className="space-y-6">
            <p className="text-gray-600 dark:text-gray-300 text-center">
              Welcome! Let's set up your point-of-sale system.
            </p>
            <div className="space-y-3">
              <button
                onClick={() => start(false)}
                className="w-full py-3 px-4 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition font-medium"
              >
                Custom Setup
              </button>
              <button
                onClick={() => start(true)}
                className="w-full py-3 px-4 bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-gray-200 rounded-xl hover:bg-gray-200 dark:hover:bg-slate-600 transition font-medium"
              >
                Quick Setup (with sample products)
              </button>
            </div>
          </div>
        )}

        {/* Business Info */}
        {step === 'business' && (
          <div className="space-y-6">
            <h2 className="text-xl font-semibold text-gray-800 dark:text-gray-100">Business Info</h2>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Business Name
                </label>
                <input
                  type="text"
                  value={business.businessName}
                  onChange={(e) => setBusiness(prev => ({ ...prev, businessName: e.target.value }))}
                  placeholder="My Store"
                  className="w-full px-4 py-2.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Currency
                </label>
                <select
                  value={business.currency}
                  onChange={(e) => setBusiness(prev => ({ ...prev, currency: e.target.value }))}
                  className="w-full px-4 py-2.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 outline-none"
                >
                  <option value="USD">USD ($)</option>
                  <option value="EUR">EUR (€)</option>
                  <option value="GBP">GBP (£)</option>
                  <option value="TRY">TRY (₺)</option>
                  <option value="JPY">JPY (¥)</option>
                </select>
              </div>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => setStep('welcome')}
                className="flex-1 py-2.5 px-4 bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-gray-200 rounded-xl hover:bg-gray-200 dark:hover:bg-slate-600 transition"
              >
                Back
              </button>
              <button
                onClick={() => { setError(''); setStep('admin'); }}
                className="flex-1 py-2.5 px-4 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition font-medium"
              >
                Next
              </button>
            </div>
          </div>
        )}

        {/* Admin Setup */}
        {step === 'admin' && (
          <div className="space-y-6">
            <h2 className="text-xl font-semibold text-gray-800 dark:text-gray-100">Admin Account</h2>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Username
                </label>
                <input
                  type="text"
                  value={admin.username}
                  onChange={(e) => setAdmin(prev => ({ ...prev, username: e.target.value }))}
                  className="w-full px-4 py-2.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Password
                </label>
                <input
                  type="password"
                  value={admin.password}
                  onChange={(e) => setAdmin(prev => ({ ...prev, password: e.target.value }))}
                  placeholder={`Min. ${MIN_PASSWORD_LENGTH} characters`}
                  className="w-full px-4 py-2.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  PIN
                </label>
                <input
                  type="password"
                  inputMode="numeric"
                  value={admin.pin}
                  onChange={(e) => setAdmin(prev => ({ ...prev, pin: e.target.value.replace(/\D/g, '') }))}
                  placeholder="4-6 digits"
                  maxLength={6}
                  className="w-full px-4 py-2.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
            </div>
            <div className="flex gap-3">
              <button
                onClick={() => { setError(''); setStep(quick ? 'welcome' : 'business'); }}
                className="flex-1 py-2.5 px-4 bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-gray-200 rounded-xl hover:bg-gray-200 dark:hover:bg-slate-600 transition"
              >
                Back
              </button>
              <button
                onClick={handleAdminNext}
                className="flex-1 py-2.5 px-4 bg-blue-600 text-white rounded-xl hover:bg-blue-700 transition font-medium"
              >
                {quick ? 'Complete Setup' : 'Next'}
              </button>
            </div>
          </div>
        )}

        {/* Tax Setup */}
        {step === 'tax' && (
          <div className="space-y-6">
            <h2 className="text-xl font-semibold text-gray-800 dark:text-gray-100">Tax Configuration</h2>
            <div className="space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Default Tax Rate (%)
                </label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={tax.taxRate}
                  onChange={(e) => setTax(prev => ({ ...prev, taxRate: parseFloat(e.target.value) || 0 }))}
                  className="w-full px-4 py-2.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 outline-none"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  Tax Type
                </label>
                <select
                  value={tax.taxType}
                  onChange={(e) => setTax(prev => ({ ...prev, taxType: e.target.value as 'exclusive' | 'inclusive' }))}
                  className="w-full px-4 py-2.5 border border-gray-300 dark:border-slate-600 rounded-lg bg-white dark:bg-slate-700 text-gray-900 dark:text-gray-100 focus:ring-2 focus:ring-blue-500 outline-none"
                >
                  <option value="exclusive">Exclusive (added to price)</option>
                  <option value="inclusive">Inclusive (included in price)</option>
                </select>
              </div>
            </div>
            <label className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-300">
              <input
                type="checkbox"
                checked={demoData}
                onChange={(e) => setDemoData(e.target.checked)}
                className="w-4 h-4"
              />
              Add sample products and customers to try the app
            </label>
            <div className="flex gap-3">
              <button
                onClick={() => setStep('admin')}
                className="flex-1 py-2.5 px-4 bg-gray-100 dark:bg-slate-700 text-gray-700 dark:text-gray-200 rounded-xl hover:bg-gray-200 dark:hover:bg-slate-600 transition"
              >
                Back
              </button>
              <button
                onClick={handleFinish}
                className="flex-1 py-2.5 px-4 bg-green-600 text-white rounded-xl hover:bg-green-700 transition font-medium"
              >
                Complete Setup
              </button>
            </div>
          </div>
        )}

        {/* Completing */}
        {step === 'completing' && (
          <div className="text-center py-8">
            <div className="animate-spin w-8 h-8 border-4 border-blue-500 border-t-transparent rounded-full mx-auto mb-4" />
            <p className="text-gray-600 dark:text-gray-300">Setting up your workspace...</p>
          </div>
        )}
      </div>
    </div>
  );
}

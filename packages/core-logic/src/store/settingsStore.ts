import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { DEFAULT_WORKSPACE_ID, PLACEHOLDER_WORKSPACE_ID } from '../database/workspace';
import {
  MAIN_CURRENCY,
  type CurrencyCode
} from '../utils/currencyConfig';

// Note: FIXED_RATE_EUR_TO_BGN and FIXED_RATE are exported from utils/currency.ts
// Do not re-export here to avoid duplicate exports

interface NotificationsConfig {
  lowStock: boolean;
  lowStockThreshold: number;
  highValueSale: boolean;
  highValueThreshold: number;
  failedSync: boolean;
  soundEnabled: boolean;
}

export interface PrinterConfig {
  /** system: any printer installed in Windows. network: an ESC/POS receipt printer on the network. */
  mode: 'system' | 'network';
  ip: string;
  port: number;
  /** Print without asking after every sale */
  autoPrint: boolean;
}

interface SettingsState {
  // Workspace
  workspaceId: string;
  workspaceName: string;
  /** The shop this till stands in. Empty: the first location. */
  locationId: string;

  // Receipt
  receiptHeader: string;
  taxRate: number; // Percentage, e.g. 20 for 20%
  currency: CurrencyCode;

  // Dual Currency
  enableDualCurrencyDisplay: boolean;

  // UI
  theme: 'dark' | 'light';
  language: string;

  // Sync
  autoSync: boolean;
  syncInterval: number; // Seconds

  // Shifts
  enableShifts: boolean;
  blindClose: boolean;
  requirePayReason: boolean;
  /** Lets a sale go through when the recorded stock is lower than what is sold */
  allowOversell: boolean;

  // Notifications
  notifications: NotificationsConfig;

  printer: PrinterConfig;
  /** Minutes without input before the till locks. 0 switches it off. */
  autoLockMinutes: number;

  // Actions
  updateSettings: (settings: Partial<Omit<SettingsState, 'updateSettings' | 'resetSettings'>>) => void;
  resetSettings: () => void;
}

const DEFAULT_NOTIFICATIONS: NotificationsConfig = {
  lowStock: true,
  lowStockThreshold: 5,
  highValueSale: true,
  highValueThreshold: 500, // EUR threshold (approx 1000 BGN)
  failedSync: true,
  soundEnabled: true,
};

const DEFAULT_SETTINGS: Omit<SettingsState, 'updateSettings' | 'resetSettings'> = {
  workspaceId: DEFAULT_WORKSPACE_ID,
  workspaceName: 'My Store',
  locationId: '',
  receiptHeader: 'PULSE POS',
  taxRate: 20,
  currency: MAIN_CURRENCY, // Uses 'EUR' from config
  enableDualCurrencyDisplay: true,
  theme: 'light',
  language: '', // empty: follow the detected language
  autoSync: true,
  syncInterval: 300,
  enableShifts: true,
  blindClose: false,
  requirePayReason: true,
  allowOversell: false,
  notifications: DEFAULT_NOTIFICATIONS,
  printer: { mode: 'system', ip: '', port: 9100, autoPrint: false },
  autoLockMinutes: 0,
};

function legacyTheme(): 'light' | 'dark' | undefined {
  try {
    return JSON.parse(localStorage.getItem('pulse-settings') ?? '{}').theme;
  } catch {
    return undefined;
  }
}

export const useSettingsStore = create<SettingsState>()(
  persist(
    (set) => ({
      ...DEFAULT_SETTINGS,

      updateSettings: (newSettings) =>
        set((state) => ({
          ...state,
          ...newSettings,
          // Deep merge notifications if provided partial
          notifications: newSettings.notifications
            ? { ...state.notifications, ...newSettings.notifications }
            : state.notifications,
        })),

      resetSettings: () => set(DEFAULT_SETTINGS),
    }),
    {
      name: 'pulse-settings-storage', // unique name
      // v1: the old placeholder workspace never matched accounts, setup or locations
      version: 2,
      // v2: the theme lived in a second entry, 'pulse-settings', that this store never saw
      // Settings saved by an older build lack newer switches: those keep their defaults
      merge: (persisted, current) => {
        const saved = (persisted ?? {}) as Partial<SettingsState>;
        return {
          ...current,
          ...saved,
          notifications: { ...current.notifications, ...saved.notifications },
          printer: { ...current.printer, ...saved.printer },
        };
      },
      migrate: (persisted) => {
        const state = { ...(persisted as SettingsState) };
        if (state.workspaceId === PLACEHOLDER_WORKSPACE_ID) state.workspaceId = DEFAULT_WORKSPACE_ID;
        const theme = legacyTheme();
        if (theme) state.theme = theme;
        return state;
      },
    }
  )
);

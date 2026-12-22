import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { Cashier } from '../database';
import { db } from '../database/dexieDb';
import { DEFAULT_WORKSPACE_ID } from '../database/workspace';
import { AuthService, isAdminRole } from '../services/AuthService';
import { LoginLockedError } from '../services/LoginThrottle';
import type { User, Role } from '../types';

interface AuthState {
  // New user system
  currentUser: User | null;
  currentRole: Role | null;
  permissions: string[];
  
  // Legacy cashier support (deprecated, for backward compatibility)
  currentCashier: Cashier | null;
  isAuthenticated: boolean;
  
  /** The account still uses a credential from the old public defaults. */
  usesDefaultSecret: boolean;

  // Session management
  sessionStartTime: string | null;
  lastActivityTime: string | null;
  
  // Actions
  login: (username: string, pinCode: string) => Promise<boolean>;
  loginWithPassword: (username: string, password: string) => Promise<boolean>;
  logout: () => void;
  getCurrentCashier: () => Cashier | null;
  hasPermission: (permissionKey: string) => boolean;
  refreshPermissions: () => Promise<void>;
  updateLastActivity: () => void;
  
  // Session timeout check
  isSessionValid: (timeoutMinutes?: number) => boolean;
}

/** Defaults that shipped before first-run setup existed; anyone can look them up. */
const OLD_DEFAULT_SECRETS = ['1234', '5678', 'admin123'];

/** The session is persisted to localStorage, so credential hashes stay out of it. */
const withoutSecrets = (user: User): User => ({ ...user, password_hash: '', pin_code: undefined });

export const useAuthStore = create<AuthState>()(
  persist(
    (set, get) => ({
      currentUser: null,
      currentRole: null,
      permissions: [],
      currentCashier: null,
      isAuthenticated: false,
      usesDefaultSecret: false,
      sessionStartTime: null,
      lastActivityTime: null,

      login: async (username: string, pinCode: string) => {
        try {
          // Initialize auth system if not done
          await AuthService.initializeAuth(DEFAULT_WORKSPACE_ID);
          
          const account = await AuthService.loginWithPin(username, pinCode);
          
          if (account && 'user' in account) {
            const { user } = account;
            const role = await AuthService.getUserRole(user.role_id);
            const permissions = role?.permissions || [];
            
            const now = new Date().toISOString();
            set({
              currentUser: withoutSecrets(user),
              currentRole: role,
              permissions,
              currentCashier: null,
              isAuthenticated: true,
              usesDefaultSecret: OLD_DEFAULT_SECRETS.includes(pinCode),
              sessionStartTime: now,
              lastActivityTime: now,
            });
            
            return true;
          }
          
          // Older accounts from the cashier table
          if (account) {
            const { cashier } = account;
            // Map legacy cashier role to permissions
            const legacyPermissions = getLegacyPermissions(cashier.role);
            const now = new Date().toISOString();
            
            set({
              currentUser: null,
              currentRole: null,
              permissions: legacyPermissions,
              currentCashier: { ...cashier, pin_code: '' },
              isAuthenticated: true,
              usesDefaultSecret: OLD_DEFAULT_SECRETS.includes(pinCode),
              sessionStartTime: now,
              lastActivityTime: now,
            });
            return true;
          }
          
          return false;
        } catch (error) {
          if (error instanceof LoginLockedError) throw error;
          console.error('❌ Login error:', error);
          return false;
        }
      },

      loginWithPassword: async (username: string, password: string) => {
        try {
          // Initialize auth system if not done
          await AuthService.initializeAuth(DEFAULT_WORKSPACE_ID);
          
          const user = await AuthService.loginWithPassword(username, password);
          
          if (user) {
            const role = await AuthService.getUserRole(user.role_id);
            const permissions = role?.permissions || [];
            
            const now = new Date().toISOString();
            set({
              currentUser: withoutSecrets(user),
              currentRole: role,
              permissions,
              currentCashier: null,
              isAuthenticated: true,
              usesDefaultSecret: OLD_DEFAULT_SECRETS.includes(password),
              sessionStartTime: now,
              lastActivityTime: now,
            });
            
            return true;
          }
          
          return false;
        } catch (error) {
          if (error instanceof LoginLockedError) throw error;
          console.error('❌ Password login error:', error);
          return false;
        }
      },

      logout: () => {
        const state = get();
        
        // Log the logout activity
        const account = state.currentUser ?? state.currentCashier;
        if (account) {
          AuthService.logActivity(account.workspace_id, account.id, 'logout', 'user', account.id, 'User logged out')
            .catch(console.error);
        }
        
        set({
          currentUser: null,
          currentRole: null,
          permissions: [],
          currentCashier: null,
          isAuthenticated: false,
          usesDefaultSecret: false,
          sessionStartTime: null,
          lastActivityTime: null,
        });
      },

      getCurrentCashier: () => {
        return get().currentCashier;
      },

      hasPermission: (permissionKey: string) => {
        const { permissions, currentRole } = get();
        
        // Admin has all permissions
        if (isAdminRole(currentRole)) return true;
        
        return permissions.includes(permissionKey);
      },

      /** Re-reads the signed-in account: role changes apply at once, a deactivated person is signed out */
      refreshPermissions: async () => {
        const session = () => get().currentUser?.id ?? get().currentCashier?.id;
        const id = session();
        if (!id) return;

        const user = await db.users.get(id);
        if (user?.is_active && !user._deleted) {
          const role = await AuthService.getUserRole(user.role_id);
          const usable = role && !(role as { _deleted?: boolean })._deleted ? role : null;
          if (session() !== id) return;
          // An older account that was moved to Users keeps its id and carries on as that user
          set({ currentUser: withoutSecrets(user), currentCashier: null, currentRole: usable, permissions: usable?.permissions ?? [] });
          return;
        }

        const cashier = get().currentCashier ? await db.cashiers.get(id) : undefined;
        if (session() !== id) return;
        if (cashier?.is_active && !cashier._deleted) {
          set({ currentCashier: { ...cashier, pin_code: '' }, permissions: getLegacyPermissions(cashier.role) });
          return;
        }
        get().logout();
      },

      updateLastActivity: () => {
        set({ lastActivityTime: new Date().toISOString() });
      },

      isSessionValid: (timeoutMinutes = 30) => {
        const { lastActivityTime, isAuthenticated } = get();
        if (!isAuthenticated || !lastActivityTime) return false;
        
        const lastActivity = new Date(lastActivityTime);
        const now = new Date();
        const diffMinutes = (now.getTime() - lastActivity.getTime()) / (1000 * 60);
        
        return diffMinutes < timeoutMinutes;
      },
    }),
    {
      name: 'pulse-auth',
      // v1: older sessions stored credential hashes in localStorage, drop them
      version: 1,
      migrate: () => ({}) as AuthState,
      partialize: (state) => ({
        currentUser: state.currentUser,
        currentRole: state.currentRole,
        permissions: state.permissions,
        currentCashier: state.currentCashier,
        isAuthenticated: state.isAuthenticated,
        sessionStartTime: state.sessionStartTime,
        lastActivityTime: state.lastActivityTime,
      }),
    }
  )
);

// Map legacy cashier roles to permission sets
function getLegacyPermissions(role: 'admin' | 'manager' | 'cashier'): string[] {
  switch (role) {
    case 'admin':
      return [
        'pos.sell', 'pos.refund', 'pos.void', 'pos.discount', 'pos.price_override', 'pos.open_drawer', 'pos.park_sale',
        'inventory.view', 'inventory.edit', 'inventory.create', 'inventory.delete', 'inventory.adjust',
        'reports.view', 'reports.export', 'reports.analytics',
        'settings.general', 'settings.users', 'settings.roles', 'settings.system',
        'customers.view', 'customers.edit', 'customers.delete', 'customers.credit',
        'employees.view', 'employees.manage', 'employees.timeclock', 'employees.approve_time',
        'suppliers.view', 'suppliers.manage', 'suppliers.orders',
        'locations.view', 'locations.manage', 'locations.transfer',
      ];
    case 'manager':
      return [
        'pos.sell', 'pos.refund', 'pos.void', 'pos.discount', 'pos.price_override', 'pos.open_drawer', 'pos.park_sale',
        'inventory.view', 'inventory.edit', 'inventory.create', 'inventory.adjust',
        'reports.view', 'reports.export', 'reports.analytics',
        'settings.general',
        'customers.view', 'customers.edit', 'customers.credit',
        'employees.view', 'employees.timeclock', 'employees.approve_time',
        'suppliers.view', 'suppliers.manage', 'suppliers.orders',
        'locations.view', 'locations.transfer',
      ];
    case 'cashier':
    default:
      return [
        'pos.sell', 'pos.park_sale',
        'inventory.view',
        'customers.view', 'customers.edit',
      ];
  }
}


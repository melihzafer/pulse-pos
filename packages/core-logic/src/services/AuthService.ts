import { db, Cashier, LocalUser, LocalRole, LocalActivityLog } from '../database/dexieDb';
import { DEFAULT_WORKSPACE_ID } from '../database/workspace';
import type { User, Role, Permission, ActivityLogAction } from '../types';
import { hashSecret, verifySecret } from '../utils/credentials';
import { LoginThrottle } from './LoginThrottle';

// Default permissions for the system
export const DEFAULT_PERMISSIONS: Permission[] = [
  // POS permissions
  { id: 'perm-001', key: 'pos.sell', name: 'Process Sales', description: 'Can process sales transactions', category: 'pos' },
  { id: 'perm-002', key: 'pos.refund', name: 'Process Refunds', description: 'Can process refunds', category: 'pos' },
  { id: 'perm-003', key: 'pos.void', name: 'Void Transactions', description: 'Can void transactions', category: 'pos' },
  { id: 'perm-004', key: 'pos.discount', name: 'Apply Discounts', description: 'Can apply discounts to sales', category: 'pos' },
  { id: 'perm-005', key: 'pos.price_override', name: 'Override Prices', description: 'Can override product prices', category: 'pos' },
  { id: 'perm-006', key: 'pos.open_drawer', name: 'Open Cash Drawer', description: 'Can open cash drawer without sale', category: 'pos' },
  { id: 'perm-007', key: 'pos.park_sale', name: 'Park Sales', description: 'Can park sales for later', category: 'pos' },
  
  // Inventory permissions
  { id: 'perm-010', key: 'inventory.view', name: 'View Inventory', description: 'Can view inventory', category: 'inventory' },
  { id: 'perm-011', key: 'inventory.edit', name: 'Edit Products', description: 'Can edit product details', category: 'inventory' },
  { id: 'perm-012', key: 'inventory.create', name: 'Create Products', description: 'Can create new products', category: 'inventory' },
  { id: 'perm-013', key: 'inventory.delete', name: 'Delete Products', description: 'Can delete products', category: 'inventory' },
  { id: 'perm-014', key: 'inventory.adjust', name: 'Adjust Stock', description: 'Can adjust stock levels', category: 'inventory' },
  
  // Reports permissions
  { id: 'perm-020', key: 'reports.view', name: 'View Reports', description: 'Can view reports', category: 'reports' },
  { id: 'perm-021', key: 'reports.export', name: 'Export Reports', description: 'Can export reports', category: 'reports' },
  { id: 'perm-022', key: 'reports.analytics', name: 'View Analytics', description: 'Can view analytics dashboard', category: 'reports' },
  
  // Settings permissions
  { id: 'perm-030', key: 'settings.general', name: 'General Settings', description: 'Can modify general settings', category: 'settings' },
  { id: 'perm-031', key: 'settings.users', name: 'User Management', description: 'Can manage users', category: 'settings' },
  { id: 'perm-032', key: 'settings.roles', name: 'Role Management', description: 'Can manage roles', category: 'settings' },
  { id: 'perm-033', key: 'settings.system', name: 'System Settings', description: 'Can modify system settings', category: 'settings' },
  
  // Customer permissions
  { id: 'perm-040', key: 'customers.view', name: 'View Customers', description: 'Can view customer list', category: 'customers' },
  { id: 'perm-041', key: 'customers.edit', name: 'Edit Customers', description: 'Can edit customer details', category: 'customers' },
  { id: 'perm-042', key: 'customers.delete', name: 'Delete Customers', description: 'Can delete customers', category: 'customers' },
  { id: 'perm-043', key: 'customers.credit', name: 'Manage Store Credit', description: 'Can issue/manage store credit', category: 'customers' },
  
  // Employee permissions
  { id: 'perm-050', key: 'employees.view', name: 'View Employees', description: 'Can view employee list', category: 'employees' },
  { id: 'perm-051', key: 'employees.manage', name: 'Manage Employees', description: 'Can manage employees', category: 'employees' },
  { id: 'perm-052', key: 'employees.timeclock', name: 'View Time Clock', description: 'Can view time clock entries', category: 'employees' },
  { id: 'perm-053', key: 'employees.approve_time', name: 'Approve Time', description: 'Can approve time clock entries', category: 'employees' },
  
  // Supplier permissions
  { id: 'perm-060', key: 'suppliers.view', name: 'View Suppliers', description: 'Can view suppliers', category: 'suppliers' },
  { id: 'perm-061', key: 'suppliers.manage', name: 'Manage Suppliers', description: 'Can manage suppliers', category: 'suppliers' },
  { id: 'perm-062', key: 'suppliers.orders', name: 'Manage Purchase Orders', description: 'Can create/manage POs', category: 'suppliers' },
  
  // Location permissions
  { id: 'perm-070', key: 'locations.view', name: 'View Locations', description: 'Can view all locations', category: 'locations' },
  { id: 'perm-071', key: 'locations.manage', name: 'Manage Locations', description: 'Can manage locations', category: 'locations' },
  { id: 'perm-072', key: 'locations.transfer', name: 'Stock Transfers', description: 'Can manage stock transfers', category: 'locations' },
];

// Default roles with permission sets
export const DEFAULT_ROLES: Omit<Role, 'id' | 'workspace_id' | 'created_at'>[] = [
  {
    name: 'Admin',
    description: 'Full access to all features',
    is_system: true,
    permissions: DEFAULT_PERMISSIONS.map(p => p.key),
  },
  {
    name: 'Manager',
    description: 'Can manage store operations, approve refunds and discounts',
    is_system: true,
    permissions: [
      'pos.sell', 'pos.refund', 'pos.void', 'pos.discount', 'pos.price_override', 'pos.open_drawer', 'pos.park_sale',
      'inventory.view', 'inventory.edit', 'inventory.create', 'inventory.adjust',
      'reports.view', 'reports.export', 'reports.analytics',
      'settings.general',
      'customers.view', 'customers.edit', 'customers.credit',
      'employees.view', 'employees.timeclock', 'employees.approve_time',
      'suppliers.view', 'suppliers.manage', 'suppliers.orders',
      'locations.view', 'locations.transfer',
    ],
  },
  {
    name: 'Cashier',
    description: 'Can process sales and view basic reports',
    is_system: true,
    permissions: [
      'pos.sell', 'pos.park_sale',
      'inventory.view',
      'customers.view', 'customers.edit',
    ],
  },
  {
    name: 'Stock Clerk',
    description: 'Can manage inventory only',
    is_system: true,
    permissions: [
      'inventory.view', 'inventory.edit', 'inventory.create', 'inventory.adjust',
      'suppliers.view', 'suppliers.orders',
      'locations.view', 'locations.transfer',
    ],
  },
];

export const PERMISSION_KEYS: readonly string[] = DEFAULT_PERMISSIONS.map(p => p.key);
export const MIN_STAFF_PASSWORD_LENGTH = 6;

export const isValidPin = (pin: string) => /^\d{4,6}$/.test(pin);
/** One repeated digit or a straight run, the first things anyone would try */
export const isWeakPin = (pin: string) => /^(\d)\1+$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin);

/** Only the built-in role counts: a custom role that happens to be called Admin gets no extra rights */
export const isAdminRole = (role?: (Pick<Role, 'name' | 'is_system'> & { _deleted?: boolean }) | null) =>
  Boolean(role?.is_system) && role?.name === 'Admin' && !role?._deleted;

/** Keys the old role editor saved, which no screen ever checked */
const LEGACY_PERMISSION_KEYS: Record<string, string[]> = {
  'pos.access': ['pos.sell'],
  'inventory.manage': ['inventory.edit', 'inventory.create', 'inventory.delete'],
  'inventory.transfer': ['locations.transfer'],
  'customers.manage': ['customers.edit', 'customers.delete'],
  'admin.users': ['settings.users'],
  'admin.roles': ['settings.roles'],
  'admin.settings': ['settings.general', 'settings.system'],
  'admin.locations': ['locations.manage'],
};

/**
 * Splits a stored role into what the app understands and what it does not.
 * `permissions` is the suggested repair; nothing is granted until someone saves it.
 */
export function repairPermissions(keys: string[]): { permissions: string[]; unknown: string[] } {
  const unknown = keys.filter(k => !PERMISSION_KEYS.includes(k));
  const wanted = new Set(keys.flatMap(k => (PERMISSION_KEYS.includes(k) ? [k] : LEGACY_PERMISSION_KEYS[k] ?? [])));
  return { permissions: PERMISSION_KEYS.filter(k => wanted.has(k)), unknown };
}

export type StaffErrorCode =
  | 'MISSING' | 'USERNAME_SHORT' | 'USERNAME_TAKEN' | 'NAME_REQUIRED' | 'ROLE_REQUIRED' | 'SECRET_REQUIRED'
  | 'PIN_FORMAT' | 'PIN_WEAK' | 'PASSWORD_SHORT' | 'SELF' | 'LAST_ADMIN' | 'ADMIN_ONLY' | 'ABOVE_YOU'
  | 'SYSTEM_ROLE' | 'ROLE_IN_USE' | 'ROLE_NAME_TAKEN';

/** A refused change to accounts or roles. Screens translate `code`. */
export class StaffError extends Error {
  constructor(public readonly code: StaffErrorCode) {
    super(code);
    this.name = 'StaffError';
  }
}

const checkPin = (pin: string) => {
  if (!isValidPin(pin)) throw new StaffError('PIN_FORMAT');
  if (isWeakPin(pin)) throw new StaffError('PIN_WEAK');
};
const checkPassword = (password: string) => {
  if (password.length < MIN_STAFF_PASSWORD_LENGTH) throw new StaffError('PASSWORD_SHORT');
};
const checkUsername = (username: string) => {
  if (username.length < 3 || /\s/.test(username)) throw new StaffError('USERNAME_SHORT');
};

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();
const accountKey = (username: string) => `login:${username.trim().toLowerCase()}`;

export const AuthService = {
  /**
   * Initialize default permissions and roles. The first admin is created by the
   * owner in the setup wizard, there is no default account.
   */
  async initializeAuth(workspaceId: string): Promise<void> {
    // Check if already initialized
    const existingRoles = await db.roles.where('workspace_id').equals(workspaceId).count();
    if (existingRoles > 0) {
      return; // Already initialized
    }

    // Add default permissions
    const existingPerms = await db.permissions.count();
    if (existingPerms === 0) {
      await db.permissions.bulkAdd(DEFAULT_PERMISSIONS.map(p => ({
        ...p,
        _synced: false,
      })));
    }

    // Add default roles
    for (const roleData of DEFAULT_ROLES) {
      const roleId = crypto.randomUUID();
      const role: LocalRole = {
        id: roleId,
        workspace_id: workspaceId,
        ...roleData,
        created_at: new Date().toISOString(),
        _synced: false,
        _dirty: true,
      };
      await db.roles.add(role);
    }
  },

  /** True until the first account exists on this device. */
  async needsSetup(): Promise<boolean> {
    const [users, cashiers] = await Promise.all([
      db.users.filter(u => !u._deleted).count(),
      db.cashiers.filter(c => !c._deleted).count(),
    ]);
    return users + cashiers === 0;
  },

  /** Creates the owner account chosen during first-run setup. */
  async createFirstAdmin(data: {
    workspaceId: string;
    username: string;
    fullName: string;
    password: string;
    pin: string;
  }): Promise<User> {
    if (!(await this.needsSetup())) throw new Error('Setup is already complete');
    await this.initializeAuth(data.workspaceId);
    const adminRole = await db.roles
      .where('workspace_id')
      .equals(data.workspaceId)
      .filter(r => r.is_system && r.name === 'Admin' && !r._deleted)
      .first();
    if (!adminRole) throw new Error('Admin role is missing');
    return this.createUser({ ...data, roleId: adminRole.id });
  },

  /**
   * Login with username and password
   */
  async loginWithPassword(username: string, password: string): Promise<User | null> {
    const users = await findUsers(username);
    if (users.length === 0) return null;

    await LoginThrottle.begin(accountKey(username));
    for (const user of users) {
      const { valid, needsRehash } = await verifySecret(password, user.password_hash, 'password');
      if (!valid) continue;
      await LoginThrottle.succeed(accountKey(username));
      return finishLogin(user, needsRehash ? { password_hash: await hashSecret(password) } : {}, 'password');
    }
    await logFailedLogin(users[0]);
    return null;
  },

  /**
   * Login with username and PIN (quick login for POS). Accounts from the older
   * cashier table are accepted too. Both count as one attempt for the lockout.
   */
  async loginWithPin(username: string, pin: string): Promise<{ user: User } | { cashier: Cashier } | null> {
    const users = await findUsers(username);
    const cashiers = await db.cashiers
      .filter(c => sameName(c.username, username) && c.is_active && !c._deleted)
      .toArray();
    if (users.length + cashiers.length === 0) return null;

    await LoginThrottle.begin(accountKey(username));
    for (const user of users) {
      const { valid, needsRehash } = await verifySecret(pin, user.pin_code, 'pin');
      if (!valid) continue;
      await LoginThrottle.succeed(accountKey(username));
      return { user: await finishLogin(user, needsRehash ? { pin_code: await hashSecret(pin) } : {}, 'PIN') };
    }
    for (const cashier of cashiers) {
      const { valid, needsRehash } = await verifySecret(pin, cashier.pin_code, 'pin');
      if (!valid) continue;
      await LoginThrottle.succeed(accountKey(username));
      if (needsRehash) {
        await db.cashiers.update(cashier.id, { pin_code: await hashSecret(pin), _dirty: true });
      }
      await AuthService.logActivity(cashier.workspace_id, cashier.id, 'login', 'user', cashier.id, 'User logged in with PIN');
      return { cashier };
    }
    await logFailedLogin(users[0] ?? cashiers[0]);
    return null;
  },

  /**
   * Someone who is not an administrator may only hand out, change or take over permissions
   * they hold themselves. Older sign-ins without a user record keep their old rules.
   */
  async assertWithin(actorId: string | undefined, permissions: string[]): Promise<void> {
    if (!actorId || !(await db.users.get(actorId)) || (await this.isAdminAccount(actorId))) return;
    const held = new Set<string>(await this.getUserPermissions(actorId));
    // Keys from older builds grant nothing, so they stand in nobody's way
    if (permissions.some((key) => PERMISSION_KEYS.includes(key) && !held.has(key))) throw new StaffError('ABOVE_YOU');
  },

  /**
   * Get user's role. A role that was deleted grants nothing, so it reads as missing.
   */
  async getUserRole(roleId: string): Promise<Role | null> {
    const role = await db.roles.get(roleId);
    if (!role || role._deleted) return null;
    return role;
  },

  /**
   * Check if user has a specific permission
   */
  async hasPermission(userId: string, permissionKey: string): Promise<boolean> {
    const user = await db.users.get(userId);
    if (!user || !user.is_active || user._deleted) return false;

    const role = await db.roles.get(user.role_id);
    if (!role || role._deleted) return false;

    // The built-in Admin may do everything, whatever list happens to be stored
    return isAdminRole(role) || role.permissions.includes(permissionKey);
  },

  /**
   * Get all permissions for a user
   */
  async getUserPermissions(userId: string): Promise<string[]> {
    const user = await db.users.get(userId);
    if (!user || !user.is_active || user._deleted) return [];

    const role = await db.roles.get(user.role_id);
    if (!role || role._deleted) return [];

    return isAdminRole(role) ? [...PERMISSION_KEYS] : role.permissions;
  },

  /** True when this account still signs in and holds the built-in Admin role (or is an older admin account) */
  async isAdminAccount(accountId: string): Promise<boolean> {
    const user = await db.users.get(accountId);
    if (user) {
      if (user.is_active !== true || user._deleted) return false;
      const role = await db.roles.get(user.role_id);
      if (!role || role._deleted) return false;
      return isAdminRole(role);
    }
    const cashier = await db.cashiers.get(accountId);
    if (!cashier) return false;
    return cashier.is_active === true && !cashier._deleted && cashier.role === 'admin';
  },

  /** How many people can still sign in as administrator */
  async countActiveAdmins(): Promise<number> {
    const adminRoles = new Set((await db.roles.toArray()).filter(r => isAdminRole(r) && !r._deleted).map(r => r.id));
    const [users, cashiers] = await Promise.all([
      db.users.filter(u => u.is_active && !u._deleted && adminRoles.has(u.role_id)).count(),
      db.cashiers.filter(c => c.is_active && !c._deleted && c.role === 'admin').count(),
    ]);
    return users + cashiers;
  },

  /**
   * Create a new user. A PIN, a password or both; without a password the account can
   * only sign in with its PIN. `actorId` is the signed-in person.
   */
  async createUser(userData: {
    workspaceId: string;
    username: string;
    email?: string;
    password?: string;
    fullName: string;
    roleId: string;
    locationId?: string;
    pin?: string;
    employeeId?: string;
    commissionRate?: number;
    hourlyRate?: number;
  }, actorId?: string): Promise<User> {
    const username = userData.username.trim();
    const fullName = userData.fullName.trim();
    checkUsername(username);
    if (!fullName) throw new StaffError('NAME_REQUIRED');
    if (!userData.pin && !userData.password) throw new StaffError('SECRET_REQUIRED');
    if (userData.pin) checkPin(userData.pin);
    if (userData.password) checkPassword(userData.password);

    // Hashing is slow and would let an IndexedDB transaction close, so it happens first
    const passwordHash = userData.password ? await hashSecret(userData.password) : '';
    const pinHash = userData.pin ? await hashSecret(userData.pin) : undefined;

    return db.transaction('rw', db.users, db.cashiers, db.roles, async () => {
      const role = await db.roles.get(userData.roleId);
      if (!role || role._deleted) throw new StaffError('ROLE_REQUIRED');
      if (actorId && isAdminRole(role) && !(await this.isAdminAccount(actorId))) throw new StaffError('ADMIN_ONLY');
      await this.assertWithin(actorId, role.permissions);
      if (await isUsernameTaken(username)) throw new StaffError('USERNAME_TAKEN');

      const user: LocalUser = {
        id: crypto.randomUUID(),
        workspace_id: userData.workspaceId,
        username,
        email: userData.email?.trim() || undefined,
        password_hash: passwordHash,
        full_name: fullName,
        role_id: userData.roleId,
        location_id: userData.locationId,
        is_active: true,
        pin_code: pinHash,
        employee_id: userData.employeeId,
        commission_rate: userData.commissionRate || 0,
        hourly_rate: userData.hourlyRate,
        created_at: new Date().toISOString(),
        _synced: false,
        _dirty: true,
      };

      await db.users.add(user);
      return user;
    });
  },

  /**
   * Update a user. `null` clears an optional value. Refuses anything that would leave
   * the shop without an administrator, or lock the signed-in person (`actorId`) out.
   */
  async updateUser(userId: string, updates: Partial<{
    username: string;
    email: string | null;
    fullName: string;
    roleId: string;
    locationId: string;
    isActive: boolean;
    password: string;
    pin: string;
    employeeId: string;
    commissionRate: number;
    hourlyRate: number | null;
  }>, actorId?: string): Promise<void> {
    const updateData: Partial<LocalUser> = {
      updated_at: new Date().toISOString(),
      _dirty: true,
    };

    if (updates.password !== undefined) {
      checkPassword(updates.password);
      updateData.password_hash = await hashSecret(updates.password);
    }
    if (updates.pin !== undefined) {
      checkPin(updates.pin);
      updateData.pin_code = await hashSecret(updates.pin);
    }
    if (updates.email !== undefined) updateData.email = updates.email?.trim() || undefined;
    if (updates.fullName !== undefined) {
      if (!updates.fullName.trim()) throw new StaffError('NAME_REQUIRED');
      updateData.full_name = updates.fullName.trim();
    }
    if (updates.roleId !== undefined) updateData.role_id = updates.roleId;
    if (updates.locationId !== undefined) updateData.location_id = updates.locationId;
    if (updates.isActive !== undefined) updateData.is_active = updates.isActive;
    if (updates.employeeId !== undefined) updateData.employee_id = updates.employeeId;
    if (updates.commissionRate !== undefined) updateData.commission_rate = updates.commissionRate;
    if (updates.hourlyRate !== undefined) updateData.hourly_rate = updates.hourlyRate ?? undefined;

    await db.transaction('rw', db.users, db.cashiers, db.roles, async () => {
      const user = await db.users.get(userId);
      if (!user || user._deleted) throw new StaffError('MISSING');

      const roleChanges = updates.roleId !== undefined && updates.roleId !== user.role_id;
      if (actorId === userId && (updates.isActive === false || roleChanges)) throw new StaffError('SELF');

      const role = await db.roles.get(user.role_id);
      const nextRole = roleChanges ? await db.roles.get(updates.roleId!) : role;
      if (roleChanges && (!nextRole || nextRole._deleted)) throw new StaffError('ROLE_REQUIRED');
      if (actorId && (isAdminRole(role) || isAdminRole(nextRole)) && !(await this.isAdminAccount(actorId))) {
        throw new StaffError('ADMIN_ONLY');
      }
      if (actorId !== userId) await this.assertWithin(actorId, [...(role && !role._deleted ? role.permissions : []), ...(nextRole && !nextRole._deleted ? nextRole.permissions : [])]);
      const losesAdmin = isAdminRole(role) && user.is_active && (updates.isActive === false || !isAdminRole(nextRole));
      if (losesAdmin && (await this.countActiveAdmins()) <= 1) throw new StaffError('LAST_ADMIN');

      if (updates.username !== undefined && updates.username.trim() !== user.username) {
        const username = updates.username.trim();
        checkUsername(username);
        if (await isUsernameTaken(username, userId)) throw new StaffError('USERNAME_TAKEN');
        updateData.username = username;
      }

      await db.users.update(userId, updateData);
    });
  },

  resetPin(userId: string, pin: string, actorId?: string): Promise<void> {
    return this.updateUser(userId, { pin }, actorId);
  },

  /**
   * Turns an account from the older cashier table into a user, with the same PIN and
   * the same id, so its past sales and hours stay with the person.
   */
  async moveCashierToUser(
    cashierId: string,
    options: { workspaceId: string; username?: string; actorId?: string },
  ): Promise<User> {
    await this.initializeAuth(options.workspaceId);
    const source = await db.cashiers.get(cashierId);
    if (!source || source._deleted) throw new StaffError('MISSING');
    const pinHash = source.pin_code.startsWith('$2') ? source.pin_code : await hashSecret(source.pin_code);
    const username = (options.username ?? source.username).trim();
    checkUsername(username);
    const roleName = { admin: 'Admin', manager: 'Manager', cashier: 'Cashier' }[source.role];

    return db.transaction('rw', db.users, db.cashiers, db.roles, async () => {
      const cashier = await db.cashiers.get(cashierId);
      if (!cashier || cashier._deleted) throw new StaffError('MISSING');
      if (options.actorId && cashier.role === 'admin' && !(await this.isAdminAccount(options.actorId))) {
        throw new StaffError('ADMIN_ONLY');
      }
      const role = await db.roles
        .filter(r => r.workspace_id === options.workspaceId && r.is_system && r.name === roleName && !r._deleted)
        .first();
      if (!role) throw new StaffError('ROLE_REQUIRED');
      await this.assertWithin(options.actorId, role.permissions);
      if (await db.users.filter(u => sameName(u.username, username) && !u._deleted).first()) {
        throw new StaffError('USERNAME_TAKEN');
      }
      const user: LocalUser = {
        id: cashier.id,
        workspace_id: options.workspaceId,
        username,
        password_hash: '',
        full_name: cashier.full_name || cashier.username,
        role_id: role.id,
        is_active: cashier.is_active,
        pin_code: pinHash,
        commission_rate: 0,
        created_at: cashier.created_at || new Date().toISOString(),
        _synced: false,
        _dirty: true,
      };
      await db.users.add(user);
      await db.cashiers.update(cashierId, { is_active: false, _deleted: true, _dirty: true });
      return user;
    });
  },

  /** Switches an older account on or off, with the same guards as for users */
  async setCashierActive(cashierId: string, isActive: boolean, actorId?: string): Promise<void> {
    await this.changeCashier(cashierId, { is_active: isActive }, actorId);
  },

  async deleteCashier(cashierId: string, actorId?: string): Promise<void> {
    await this.changeCashier(cashierId, { _deleted: true }, actorId);
  },

  async changeCashier(cashierId: string, change: { is_active?: boolean; _deleted?: boolean }, actorId?: string): Promise<void> {
    const removes = change.is_active === false || change._deleted === true;
    if (actorId === cashierId && removes) throw new StaffError('SELF');
    await db.transaction('rw', db.users, db.cashiers, db.roles, async () => {
      const cashier = await db.cashiers.get(cashierId);
      if (!cashier || cashier._deleted) throw new StaffError('MISSING');
      if (cashier.role === 'admin') {
        if (actorId && !(await this.isAdminAccount(actorId))) throw new StaffError('ADMIN_ONLY');
        if (removes && cashier.is_active && (await this.countActiveAdmins()) <= 1) throw new StaffError('LAST_ADMIN');
      }
      const name = { admin: 'Admin', manager: 'Manager', cashier: 'Cashier' }[cashier.role];
      const role = await db.roles
        .filter(r => r.workspace_id === cashier.workspace_id && r.is_system && r.name === name && !r._deleted).first();
      const held = role?.permissions ?? DEFAULT_ROLES.find(r => r.name === name)?.permissions ?? [];
      if (actorId !== cashierId) await this.assertWithin(actorId, held);
      await db.cashiers.update(cashierId, { ...change, _dirty: true });
    });
  },

  /** Checks the PIN or password of one known account, for unlocking and colleague clock-in */
  async verifyAccount(accountId: string, secret: string): Promise<boolean> {
    const user = await db.users.get(accountId);
    const account = user ?? (await db.cashiers.get(accountId));
    if (!account || !account.is_active || account._deleted) return false;

    await LoginThrottle.begin(accountKey(account.username));
    const valid =
      (await verifySecret(secret, account.pin_code, 'pin')).valid ||
      (user !== undefined && (await verifySecret(secret, user.password_hash, 'password')).valid);
    if (valid) await LoginThrottle.succeed(accountKey(account.username));
    return valid;
  },

  /**
   * Get all users for a workspace
   */
  async getUsers(workspaceId: string): Promise<User[]> {
    return await db.users
      .where('workspace_id')
      .equals(workspaceId)
      .filter(u => !u._deleted)
      .toArray();
  },

  /**
   * Get all roles for a workspace (or all roles if no workspace specified)
   */
  async getRoles(workspaceId?: string): Promise<Role[]> {
    if (workspaceId) {
      return await db.roles
        .where('workspace_id')
        .equals(workspaceId)
        .filter(r => !r._deleted)
        .toArray();
    }
    return await db.roles.filter(r => !r._deleted).toArray();
  },

  /**
   * Get all permissions
   */
  async getPermissions(): Promise<Permission[]> {
    return await db.permissions.toArray();
  },

  /**
   * Create a custom role (simplified API)
   */
  async createRole(
    nameOrRoleData: string | {
      workspaceId: string;
      name: string;
      description?: string;
      permissions: string[];
    },
    permissions?: string[],
    description?: string,
    actorId?: string,
  ): Promise<Role> {
    let roleData: {
      workspaceId: string;
      name: string;
      description?: string;
      permissions: string[];
    };

    if (typeof nameOrRoleData === 'string') {
      // New simplified API: createRole(name, permissions, description)
      roleData = {
        workspaceId: DEFAULT_WORKSPACE_ID,
        name: nameOrRoleData,
        description,
        permissions: permissions || [],
      };
    } else {
      // Original API: createRole(roleData)
      roleData = nameOrRoleData;
    }
    
    const name = roleData.name.trim();
    if (!name) throw new StaffError('NAME_REQUIRED');
    await this.assertWithin(actorId, roleData.permissions.filter(k => PERMISSION_KEYS.includes(k)));

    return db.transaction('rw', db.roles, async () => {
      if (await isRoleNameTaken(roleData.workspaceId, name)) throw new StaffError('ROLE_NAME_TAKEN');
      const role: LocalRole = {
        id: crypto.randomUUID(),
        workspace_id: roleData.workspaceId,
        name,
        description: roleData.description,
        permissions: roleData.permissions.filter(k => PERMISSION_KEYS.includes(k)),
        is_system: false,
        created_at: new Date().toISOString(),
        _synced: false,
        _dirty: true,
      };

      await db.roles.add(role);
      return role;
    });
  },

  /**
   * Update a role's permissions
   */
  async updateRole(roleId: string, updates: {
    name?: string;
    description?: string;
    permissions?: string[];
  }, actorId?: string): Promise<void> {
    await db.transaction('rw', db.roles, db.users, db.cashiers, async () => {
      const role = await db.roles.get(roleId);
      if (!role || role._deleted) throw new StaffError('MISSING');
      if (role.is_system) throw new StaffError('SYSTEM_ROLE');
      if (actorId && (await db.users.get(actorId))?.role_id === roleId && !(await this.isAdminAccount(actorId))) throw new StaffError('SELF');
      await this.assertWithin(actorId, [...role.permissions, ...(updates.permissions?.filter(k => PERMISSION_KEYS.includes(k)) ?? [])]);

      const name = updates.name?.trim();
      if (name === '') throw new StaffError('NAME_REQUIRED');
      if (name && (await isRoleNameTaken(role.workspace_id, name, roleId))) throw new StaffError('ROLE_NAME_TAKEN');

      await db.roles.update(roleId, {
        ...updates,
        ...(name ? { name } : {}),
        ...(updates.permissions ? { permissions: updates.permissions.filter(k => PERMISSION_KEYS.includes(k)) } : {}),
        updated_at: new Date().toISOString(),
        _dirty: true,
      });
    });
  },

  /**
   * Verify manager PIN for sensitive operations
   */
  async verifyManagerPin(pin: string, workspaceId: string): Promise<boolean> {
    const key = `manager-pin:${workspaceId}`;
    await LoginThrottle.begin(key);

    const roles = await db.roles.where('workspace_id').equals(workspaceId).toArray();
    const managerRoles = new Set(
      roles
        .filter(r => !r._deleted && (isAdminRole(r) || r.permissions.includes('pos.refund') || r.permissions.includes('pos.void')))
        .map(r => r.id),
    );
    const managers = await db.users
      .where('workspace_id')
      .equals(workspaceId)
      .filter(u => u.is_active && !u._deleted && !!u.pin_code && managerRoles.has(u.role_id))
      .toArray();

    // Older accounts still sign in with their own role; a manager or an admin can refund and void
    const olderManagers = await db.cashiers
      .where('workspace_id')
      .equals(workspaceId)
      .filter(c => c.is_active && !c._deleted && !!c.pin_code && (c.role === 'admin' || c.role === 'manager'))
      .toArray();

    for (const account of [...managers, ...olderManagers]) {
      if ((await verifySecret(pin, account.pin_code, 'pin')).valid) {
        await LoginThrottle.succeed(key);
        return true;
      }
    }
    return false;
  },

  /**
   * Log an activity
   */
  async logActivity(
    workspaceId: string,
    userId: string,
    action: ActivityLogAction,
    entityType: string,
    entityId?: string,
    details?: string,
    beforeValue?: unknown,
    afterValue?: unknown
  ): Promise<void> {
    const log: LocalActivityLog = {
      id: crypto.randomUUID(),
      workspace_id: workspaceId,
      user_id: userId,
      action,
      entity_type: entityType,
      entity_id: entityId,
      before_value: beforeValue,
      after_value: afterValue,
      details,
      created_at: new Date().toISOString(),
      _synced: false,
    };

    await db.activity_logs.add(log);
  },

  /**
   * Get activity logs
   */
  async getActivityLogs(
    workspaceIdOrOptions?: string | {
      limit?: number;
      userId?: string;
      action?: string;
      entityType?: string;
      startDate?: Date;
      endDate?: Date;
    },
    options?: {
      userId?: string;
      action?: ActivityLogAction;
      entityType?: string;
      startDate?: string;
      endDate?: string;
      limit?: number;
    }
  ): Promise<LocalActivityLog[]> {
    // Handle both old API (workspaceId, options) and new API (just options)
    let actualOptions: typeof options = {};
    let workspaceId: string | undefined;

    if (typeof workspaceIdOrOptions === 'object' && workspaceIdOrOptions !== null) {
      // New API: just options object
      actualOptions = {
        userId: workspaceIdOrOptions.userId,
        action: workspaceIdOrOptions.action as ActivityLogAction | undefined,
        entityType: workspaceIdOrOptions.entityType,
        startDate: workspaceIdOrOptions.startDate?.toISOString(),
        endDate: workspaceIdOrOptions.endDate?.toISOString(),
        limit: workspaceIdOrOptions.limit,
      };
    } else if (typeof workspaceIdOrOptions === 'string') {
      // Old API: workspaceId + options
      workspaceId = workspaceIdOrOptions;
      actualOptions = options || {};
    }

    let results = await db.activity_logs.toArray();

    if (workspaceId) {
      results = results.filter(log => log.workspace_id === workspaceId);
    }
    if (actualOptions?.userId) {
      results = results.filter(log => log.user_id === actualOptions.userId);
    }
    if (actualOptions?.action) {
      results = results.filter(log => log.action === actualOptions.action);
    }
    if (actualOptions?.entityType) {
      results = results.filter(log => log.entity_type === actualOptions.entityType);
    }
    if (actualOptions?.startDate) {
      results = results.filter(log => log.created_at >= actualOptions.startDate!);
    }
    if (actualOptions?.endDate) {
      results = results.filter(log => log.created_at <= actualOptions.endDate!);
    }

    // Sort by created_at descending
    results.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    if (actualOptions?.limit) {
      results = results.slice(0, actualOptions.limit);
    }

    return results;
  },

  /**
   * Get all users (simplified API for UI)
   */
  async getAllUsers(): Promise<LocalUser[]> {
    return await db.users.filter(u => !u._deleted).toArray();
  },

  /**
   * Delete a user
   */
  async deleteUser(userId: string, actorId?: string): Promise<void> {
    if (actorId === userId) throw new StaffError('SELF');
    await db.transaction('rw', db.users, db.cashiers, db.roles, async () => {
      const user = await db.users.get(userId);
      if (!user || user._deleted) return;
      const role = await db.roles.get(user.role_id);
      if (isAdminRole(role) && actorId && !(await this.isAdminAccount(actorId))) throw new StaffError('ADMIN_ONLY');
      await this.assertWithin(actorId, role && !role._deleted ? role.permissions : []);
      if (isAdminRole(role)) {
        if (user.is_active && (await this.countActiveAdmins()) <= 1) throw new StaffError('LAST_ADMIN');
      }
      await db.users.update(userId, { _deleted: true, _dirty: true });
    });
  },

  /**
   * Reset password
   */
  resetPassword(userId: string, newPassword: string, actorId?: string): Promise<void> {
    return this.updateUser(userId, { password: newPassword }, actorId);
  },

  /**
   * Delete a role
   */
  async deleteRole(roleId: string, actorId?: string): Promise<void> {
    await db.transaction('rw', db.roles, db.users, db.cashiers, async () => {
      const role = await db.roles.get(roleId);
      if (!role) return;
      if (role.is_system) throw new StaffError('SYSTEM_ROLE');
      await this.assertWithin(actorId, role.permissions);
      if (await db.users.filter(u => u.role_id === roleId && !u._deleted).count()) throw new StaffError('ROLE_IN_USE');
      await db.roles.update(roleId, { _deleted: true, _dirty: true });
    });
  },

  /** One page of the activity log, newest first. `from` and `to` are ISO times. */
  async getActivityPage(query: {
    workspaceId: string;
    userId?: string;
    action?: string;
    entityType?: string;
    from?: string;
    to?: string;
    matches?: (log: LocalActivityLog) => boolean;
    limit: number;
  }): Promise<{ rows: LocalActivityLog[]; hasMore: boolean }> {
    const rows = await db.activity_logs
      .where('created_at')
      .between(query.from ?? '', query.to ?? '\uffff', true, true)
      .reverse()
      .filter(log =>
        log.workspace_id === query.workspaceId &&
        (!query.userId || log.user_id === query.userId) &&
        (!query.action || log.action === query.action) &&
        (!query.entityType || log.entity_type === query.entityType) &&
        (!query.matches || query.matches(log)))
      .limit(query.limit + 1)
      .toArray();
    return { rows: rows.slice(0, query.limit), hasMore: rows.length > query.limit };
  },
};

/** Sign-in goes by username, so it has to be free among users and older accounts alike */
async function isUsernameTaken(username: string, exceptId?: string): Promise<boolean> {
  const [user, cashier] = await Promise.all([
    db.users.filter(u => u.id !== exceptId && !u._deleted && sameName(u.username, username)).first(),
    db.cashiers.filter(c => !c._deleted && sameName(c.username, username)).first(),
  ]);
  return Boolean(user ?? cashier);
}

async function isRoleNameTaken(workspaceId: string, name: string, exceptId?: string): Promise<boolean> {
  return Boolean(await db.roles
    .where('workspace_id')
    .equals(workspaceId)
    .filter(r => r.id !== exceptId && !r._deleted && sameName(r.name, name))
    .first());
}

/** The owner wants to see guessing attempts; a missing log line must not break sign-in */
async function logFailedLogin(account: { id: string; workspace_id: string } | undefined): Promise<void> {
  if (!account) return;
  try {
    await AuthService.logActivity(account.workspace_id, account.id, 'login', 'failed_login', account.id, 'Failed sign-in');
  } catch (error) {
    console.error('Activity was not logged:', error);
  }
}

const findUsers = (username: string): Promise<LocalUser[]> =>
  db.users.filter(u => sameName(u.username, username) && u.is_active && !u._deleted).toArray();

async function finishLogin(user: LocalUser, rehashed: Partial<LocalUser>, method: 'PIN' | 'password'): Promise<User> {
  const updates: Partial<LocalUser> = { ...rehashed, last_login: new Date().toISOString(), _dirty: true };
  await db.users.update(user.id, updates);
  await AuthService.logActivity(user.workspace_id, user.id, 'login', 'user', user.id, `User logged in with ${method}`);
  return { ...user, ...updates };
}

import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => {
  const data = new Map<string, string>();
  (globalThis as any).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
  return data;
});

import { db } from '../../database/dexieDb';
import { DEFAULT_WORKSPACE_ID } from '../../database/workspace';
import { useAuthStore } from '../../store/authStore';
import { hashSecret, verifySecret } from '../../utils/credentials';
import { AuthService, PERMISSION_KEYS, isAdminRole } from '../AuthService';
import { LoginLockedError } from '../LoginThrottle';
import { SetupService } from '../SetupService';

const WS = 'default-workspace';
const owner = { workspaceId: WS, username: 'Owner', fullName: 'Shop Owner', password: 'correct horse', pin: '4821' };
const setup = {
  workspaceId: WS, businessName: 'Shop', adminUsername: 'Owner', adminPassword: owner.password, adminPin: owner.pin,
};

// Values produced by the oldest hash for '1234' and 'admin123'
const LEGACY_PIN = 'pin_170842';
const LEGACY_PASSWORD = `pwd_${Math.abs([...'admin123'].reduce((h, c) => ((h << 5) - h + c.charCodeAt(0)) | 0, 0)).toString(16)}`;

const stored = async () => (await db.users.where('username').equals('Owner').first())!;
const till = (over = {}) => ({
  id: 'c1', workspace_id: WS, username: 'till', pin_code: '5930', full_name: 'Till', is_active: true, role: 'cashier' as const, created_at: '', ...over,
});

beforeEach(async () => {
  await db.delete();
  await db.open();
  useAuthStore.getState().logout();
});
afterEach(() => { vi.useRealTimers(); });

describe('credential hashing', () => {
  it('salts every hash', async () => {
    const [a, b] = await Promise.all([hashSecret('4821'), hashSecret('4821')]);
    expect(a).not.toBe(b);
    expect(await verifySecret('4821', a, 'pin')).toEqual({ valid: true, needsRehash: false });
    expect((await verifySecret('4822', a, 'pin')).valid).toBe(false);
  });

  it('rejects missing, damaged and wrong-kind values', async () => {
    for (const value of [undefined, '', '$2b$10$broken', 'plain-password']) {
      expect((await verifySecret('plain-password', value, 'password')).valid).toBe(false);
    }
    expect((await verifySecret('1234', LEGACY_PIN, 'password')).valid).toBe(false);
  });
});

describe('first-run setup', () => {
  it('creates no default account', async () => {
    await AuthService.initializeAuth(WS);
    expect(await db.users.count()).toBe(0);
    expect(await SetupService.isSetupComplete()).toBe(false);
    expect(await AuthService.loginWithPassword('admin', 'admin123')).toBeNull();
    expect(await AuthService.loginWithPin('admin', '1234')).toBeNull();
  });

  it('creates exactly the admin the owner entered, and no demo data unless asked', async () => {
    await SetupService.runSetup(setup);
    expect((await db.users.toArray()).map(u => u.username)).toEqual(['Owner']);
    expect((await AuthService.getUserRole((await stored()).role_id))?.name).toBe('Admin');
    expect(await AuthService.loginWithPassword('owner', owner.password)).not.toBeNull();
    expect(await db.products.count()).toBe(0);
    expect(await SetupService.isSetupComplete()).toBe(true);
    await expect(SetupService.runSetup(setup)).rejects.toThrow('already complete');
  });

  it('adds demo data when asked', async () => {
    await SetupService.runSetup({ ...setup, seedDemoData: true });
    expect(await db.products.where('workspace_id').equals(WS).count()).toBe(22);
  });

  it('can be repeated after an interrupted run', async () => {
    const spy = vi.spyOn(AuthService, 'createFirstAdmin').mockRejectedValueOnce(new Error('closed'));
    await expect(SetupService.runSetup(setup)).rejects.toThrow('closed');
    spy.mockRestore();
    expect(await SetupService.isSetupComplete()).toBe(false);
    await SetupService.runSetup(setup);
    expect(await db.workspace_settings.count()).toBe(1);
  });

  it('applies the settings of a repeated run to what the first one created', async () => {
    const spy = vi.spyOn(AuthService, 'createFirstAdmin').mockRejectedValueOnce(new Error('closed'));
    await expect(SetupService.runSetup({
      ...setup, defaultTaxRate: 20, defaultTaxType: 'inclusive', address: 'A',
    })).rejects.toThrow('closed');
    spy.mockRestore();

    await SetupService.runSetup({ ...setup, defaultTaxRate: 10, defaultTaxType: 'exclusive', address: 'B' });

    expect(await SetupService.getSettings(WS)).toMatchObject({ default_tax_rate: 10, default_tax_type: 'exclusive' });
    const rules = await db.tax_rules.where('workspace_id').equals(WS).toArray();
    expect(rules.filter(r => r.applies_to === 'all' && r.is_default)).toMatchObject([{ rate: 10, type: 'exclusive' }]);
    expect((await db.locations.where('workspace_id').equals(WS).toArray()).map(l => l.address)).toEqual(['B']);
  });

  it('is not shown to installs that already have accounts', async () => {
    await db.cashiers.add(till());
    expect(await SetupService.isSetupComplete()).toBe(true);
  });
});

describe('login', () => {
  beforeEach(async () => { await AuthService.createFirstAdmin(owner); });

  it('accepts the right password and PIN for that user only', async () => {
    expect((await AuthService.loginWithPassword('owner', owner.password))?.username).toBe('Owner');
    expect(await AuthService.loginWithPin('OWNER', owner.pin)).toMatchObject({ user: { username: 'Owner' } });
    expect(await AuthService.loginWithPin('someone', owner.pin)).toBeNull();
    expect(await AuthService.loginWithPassword('owner', owner.pin)).toBeNull();
  });

  it('refuses inactive and deleted users', async () => {
    const { id } = await stored();
    await db.users.update(id, { is_active: false });
    expect(await AuthService.loginWithPin('owner', owner.pin)).toBeNull();
    await db.users.update(id, { is_active: true, _deleted: true });
    expect(await AuthService.loginWithPin('owner', owner.pin)).toBeNull();
  });

  it('keeps credential hashes out of localStorage', async () => {
    expect(await useAuthStore.getState().login('owner', owner.pin)).toBe(true);
    expect(useAuthStore.getState().currentUser?.username).toBe('Owner');
    expect(storage.get('pulse-auth')).toContain('Owner');
    expect(storage.get('pulse-auth')).not.toContain('$2');

    await db.cashiers.add(till());
    expect(await useAuthStore.getState().login('till', '5930')).toBe(true);
    expect(storage.get('pulse-auth')).not.toMatch(/5930|\$2/);
  });
});

describe('existing accounts', () => {
  beforeEach(async () => { await AuthService.createFirstAdmin(owner); });

  it('accepts an old hash and replaces it with bcrypt', async () => {
    await db.users.update((await stored()).id, { password_hash: LEGACY_PASSWORD, pin_code: LEGACY_PIN });
    expect(await AuthService.loginWithPin('owner', '9999')).toBeNull();
    expect((await stored()).pin_code).toBe(LEGACY_PIN);
    expect(await AuthService.loginWithPin('owner', '1234')).not.toBeNull();
    expect((await stored()).pin_code).toMatch(/^\$2/);
    expect(await AuthService.loginWithPassword('owner', 'admin123')).not.toBeNull();
    expect((await stored()).password_hash).toMatch(/^\$2/);
    expect(await AuthService.loginWithPin('owner', '1234')).not.toBeNull();
  });

  it('hashes plain-text cashier PINs on login', async () => {
    await db.cashiers.add(till());
    expect(await AuthService.loginWithPin('till', '0000')).toBeNull();
    expect(await AuthService.loginWithPin('till', '5930')).toMatchObject({ cashier: { id: 'c1' } });
    expect((await db.cashiers.get('c1'))?.pin_code).toMatch(/^\$2/);
    expect(await AuthService.loginWithPin('till', '5930')).not.toBeNull();
  });

  it('lets a cashier in who shares a username with a user', async () => {
    await db.cashiers.add(till({ username: 'owner' }));
    for (let i = 0; i < 6; i++) expect(await AuthService.loginWithPin('owner', '5930')).toMatchObject({ cashier: { id: 'c1' } });
    expect(await AuthService.loginWithPin('owner', owner.pin)).toMatchObject({ user: { username: 'Owner' } });
  });

  it('flags the old public defaults', async () => {
    await db.cashiers.add(till({ pin_code: '1234' }));
    await useAuthStore.getState().login('till', '1234');
    expect(useAuthStore.getState().usesDefaultSecret).toBe(true);
    await useAuthStore.getState().login('owner', owner.pin);
    expect(useAuthStore.getState().usesDefaultSecret).toBe(false);
  });
});

describe('manager PIN for older accounts', () => {
  it('accepts an older manager', async () => {
    await db.cashiers.add(till({ role: 'manager' }));
    expect(await AuthService.verifyManagerPin('5930', WS)).toBe(true);
  });

  it('accepts an older admin', async () => {
    await db.cashiers.add(till({ role: 'admin' }));
    expect(await AuthService.verifyManagerPin('5930', WS)).toBe(true);
  });

  it('refuses an older cashier', async () => {
    await db.cashiers.add(till({ role: 'cashier' }));
    expect(await AuthService.verifyManagerPin('5930', WS)).toBe(false);
  });

  it('refuses an inactive or deleted older manager', async () => {
    await db.cashiers.add(till({ role: 'manager', is_active: false }));
    expect(await AuthService.verifyManagerPin('5930', WS)).toBe(false);
    await db.cashiers.update('c1', { is_active: true, _deleted: true });
    expect(await AuthService.verifyManagerPin('5930', WS)).toBe(false);
  });
});

describe('activity logs', () => {
  it('returns the logs of the workspace asked for', async () => {
    await AuthService.logActivity('ws-A', 'u1', 'login', 'user', 'u1', 'A');
    await AuthService.logActivity('ws-B', 'u2', 'login', 'user', 'u2', 'B');

    expect((await AuthService.getActivityLogs('ws-A')).map(log => log.workspace_id)).toEqual(['ws-A']);
  });

  it('still takes an options object without a workspace', async () => {
    await AuthService.logActivity('ws-A', 'u1', 'login', 'user', 'u1', 'A');
    await AuthService.logActivity('ws-B', 'u2', 'login', 'user', 'u2', 'B');

    expect(await AuthService.getActivityLogs({ userId: 'u2' })).toMatchObject([{ workspace_id: 'ws-B' }]);
    expect(await AuthService.getActivityLogs({ action: 'login' })).toHaveLength(2);
  });
});

describe('the built-in Admin role', () => {
  it('is not an admin role once it is deleted', () => {
    expect(isAdminRole({ name: 'Admin', is_system: true })).toBe(true);
    expect(isAdminRole({ name: 'Admin', is_system: true, _deleted: true })).toBe(false);
  });

  it('is the only role the first account may be given', async () => {
    await db.roles.add({
      id: 'custom-admin', workspace_id: WS, name: 'Admin', is_system: false, permissions: ['pos.sell'],
      created_at: new Date().toISOString(), _synced: false, _dirty: true,
    });

    await expect(AuthService.createFirstAdmin(owner)).rejects.toThrow('Admin role is missing');
    expect(await db.users.count()).toBe(0);
  });

  it('keeps every permission whatever its stored list says', async () => {
    await AuthService.createFirstAdmin(owner);
    const admin = await db.roles.where('workspace_id').equals(WS).filter(r => r.name === 'Admin').first();
    await db.roles.update(admin!.id, { permissions: [] });

    const { id } = await stored();
    expect(await AuthService.hasPermission(id, 'pos.sell')).toBe(true);
    expect(await AuthService.getUserPermissions(id)).toEqual([...PERMISSION_KEYS]);
    expect(await AuthService.verifyManagerPin(owner.pin, WS)).toBe(true);
  });

  it('is looked for in the workspace the account moves to', async () => {
    await db.roles.bulkAdd([
      { id: 'other-manager', workspace_id: 'other', name: 'Manager', is_system: true, permissions: [], created_at: '', _synced: false, _dirty: true },
      { id: 'ws-seller', workspace_id: WS, name: 'Seller', is_system: false, permissions: [], created_at: '', _synced: false, _dirty: true },
    ]);
    await db.cashiers.add(till({ role: 'manager' }));

    await expect(AuthService.moveCashierToUser('c1', { workspaceId: WS })).rejects.toMatchObject({ code: 'ROLE_REQUIRED' });
    expect(await db.users.count()).toBe(0);
  });

  it('is where a role made by name alone is stored', async () => {
    const role = await AuthService.createRole('Seller', ['pos.sell']);

    expect(role.workspace_id).toBe(DEFAULT_WORKSPACE_ID);
    expect((await AuthService.getRoles(DEFAULT_WORKSPACE_ID)).map(r => r.id)).toContain(role.id);
  });
});

describe('throttling', () => {
  beforeEach(async () => { await AuthService.createFirstAdmin(owner); });

  it('locks after five failures, even for the right PIN, survives a restart and opens again later', async () => {
    for (let i = 0; i < 5; i++) expect(await AuthService.loginWithPin('owner', '0000')).toBeNull();
    db.close();
    await db.open();
    await expect(AuthService.loginWithPin('owner', owner.pin)).rejects.toBeInstanceOf(LoginLockedError);
    await expect(useAuthStore.getState().loginWithPassword('owner', owner.password)).rejects.toBeInstanceOf(LoginLockedError);
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() + 31_000 });
    expect(await AuthService.loginWithPin('owner', owner.pin)).not.toBeNull();
  });

  it('counts parallel guesses', async () => {
    const results = await Promise.allSettled(Array.from({ length: 12 }, () => AuthService.loginWithPin('owner', '0000')));
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(5);
  });

  it('protects the manager PIN and accepts managers only', async () => {
    const role = await AuthService.createRole({ workspaceId: WS, name: 'Seller', permissions: ['pos.sell'] });
    await AuthService.createUser({ workspaceId: WS, username: 'seller', fullName: 'S', password: 'long enough pw', pin: '7310', roleId: role.id });
    expect(await AuthService.verifyManagerPin(owner.pin, WS)).toBe(true);
    for (let i = 0; i < 5; i++) expect(await AuthService.verifyManagerPin('7310', WS)).toBe(false);
    await expect(AuthService.verifyManagerPin(owner.pin, WS)).rejects.toBeInstanceOf(LoginLockedError);
  });
});

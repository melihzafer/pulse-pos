import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const data = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => void data.set(key, value),
    removeItem: (key: string) => void data.delete(key),
  };
});

import { db } from '../../database/dexieDb';
import { useAuthStore } from '../../store/authStore';
import { AuthService, repairPermissions } from '../AuthService';
import { SetupService } from '../SetupService';
import { TimeClockService } from '../TimeClockService';

const WS = 'default-workspace';
const owner = { workspaceId: WS, username: 'owner', fullName: 'Shop Owner', password: 'long enough pw', pin: '4821' };

const roleId = async (name: string) => (await db.roles.filter(r => r.name === name).first())!.id;
const ownerId = async () => (await db.users.filter(u => u.username === 'owner').first())!.id;
const addUser = async (username: string, role: string, actorId?: string) =>
  AuthService.createUser({ workspaceId: WS, username, fullName: username, pin: '7310', roleId: await roleId(role) }, actorId);
const addCashier = (over: Record<string, unknown> = {}) =>
  db.cashiers.add({
    id: 'c1', workspace_id: WS, username: 'till', pin_code: '5930', full_name: 'Till', is_active: true,
    role: 'cashier', created_at: '2026-01-01T00:00:00.000Z', ...over,
  });

beforeEach(async () => {
  await db.delete();
  await db.open();
  useAuthStore.getState().logout();
  await AuthService.createFirstAdmin(owner);
});
afterEach(() => { vi.useRealTimers(); });

describe('the shop always keeps an administrator', () => {
  it('refuses to remove, deactivate or demote the only admin', async () => {
    const id = await ownerId();
    const manager = await roleId('Manager');
    await expect(AuthService.deleteUser(id)).rejects.toMatchObject({ code: 'LAST_ADMIN' });
    await expect(AuthService.updateUser(id, { isActive: false })).rejects.toMatchObject({ code: 'LAST_ADMIN' });
    await expect(AuthService.updateUser(id, { roleId: manager })).rejects.toMatchObject({ code: 'LAST_ADMIN' });
    expect(await db.users.get(id)).toMatchObject({ is_active: true });
  });

  it('refuses to do the same to yourself even with a second admin', async () => {
    const id = await ownerId();
    await addUser('second', 'Admin', id);
    await expect(AuthService.deleteUser(id, id)).rejects.toMatchObject({ code: 'SELF' });
    await expect(AuthService.updateUser(id, { isActive: false }, id)).rejects.toMatchObject({ code: 'SELF' });
    await expect(AuthService.updateUser(id, { roleId: await roleId('Cashier') }, id)).rejects.toMatchObject({ code: 'SELF' });
    await AuthService.updateUser(id, { fullName: 'New Name' }, id);
  });

  it('lets an admin remove another admin while one stays', async () => {
    const second = await addUser('second', 'Admin');
    await AuthService.deleteUser(second.id, await ownerId());
    await expect(AuthService.deleteUser(await ownerId())).rejects.toMatchObject({ code: 'LAST_ADMIN' });
  });

  it('lets only an admin create, raise or edit an admin', async () => {
    const manager = await addUser('manager', 'Manager');
    const cashier = await addUser('cashier', 'Cashier');
    await expect(addUser('boss', 'Admin', manager.id)).rejects.toMatchObject({ code: 'ADMIN_ONLY' });
    await expect(AuthService.updateUser(cashier.id, { roleId: await roleId('Admin') }, manager.id)).rejects.toMatchObject({ code: 'ADMIN_ONLY' });
    await expect(AuthService.resetPin(await ownerId(), '8265', manager.id)).rejects.toMatchObject({ code: 'ADMIN_ONLY' });
  });
});

describe('a person who lost their rights', () => {
  it('stops a deleted or deactivated admin from acting as one', async () => {
    const id = await ownerId();
    const second = await addUser('second', 'Admin', id);
    const third = await addUser('third', 'Admin', id);
    await AuthService.updateUser(second.id, { isActive: false }, id);
    await AuthService.deleteUser(third.id, id);

    expect(await AuthService.isAdminAccount(id)).toBe(true);
    expect(await AuthService.isAdminAccount(second.id)).toBe(false);
    expect(await AuthService.isAdminAccount(third.id)).toBe(false);

    for (const actorId of [second.id, third.id]) {
      await expect(AuthService.resetPin(id, '8265', actorId)).rejects.toMatchObject({ code: 'ADMIN_ONLY' });
      await expect(AuthService.updateUser(id, { fullName: 'Renamed' }, actorId)).rejects.toMatchObject({ code: 'ADMIN_ONLY' });
    }
  });

  it('gives a deactivated or deleted person no permissions', async () => {
    const off = await addUser('off', 'Cashier');
    const gone = await addUser('gone', 'Cashier');
    expect(await AuthService.hasPermission(off.id, 'pos.sell')).toBe(true);
    expect(await AuthService.getUserPermissions(off.id)).toContain('pos.sell');

    await AuthService.updateUser(off.id, { isActive: false });
    await db.users.update(gone.id, { _deleted: true });

    expect(await AuthService.hasPermission(off.id, 'pos.sell')).toBe(false);
    expect(await AuthService.getUserPermissions(off.id)).toEqual([]);
    expect(await AuthService.hasPermission(gone.id, 'pos.sell')).toBe(false);
    expect(await AuthService.getUserPermissions(gone.id)).toEqual([]);
  });

  it('takes every permission away when the role is deleted', async () => {
    const role = await AuthService.createRole({ workspaceId: WS, name: 'Seller', permissions: ['pos.sell'] });
    const seller = await AuthService.createUser({ workspaceId: WS, username: 'seller', fullName: 'Seller', pin: '7310', roleId: role.id });
    expect(await AuthService.getUserRole(role.id)).toMatchObject({ name: 'Seller' });
    expect(await AuthService.hasPermission(seller.id, 'pos.sell')).toBe(true);

    await db.roles.update(role.id, { _deleted: true });

    expect(await AuthService.getUserRole(role.id)).toBeNull();
    expect(await AuthService.getUserRole('no-such-role')).toBeNull();
    expect(await AuthService.hasPermission(seller.id, 'pos.sell')).toBe(false);
    expect(await AuthService.getUserPermissions(seller.id)).toEqual([]);
  });

  it('does not accept a manager PIN from someone whose role was deleted', async () => {
    const role = await AuthService.createRole({ workspaceId: WS, name: 'Refunder', permissions: ['pos.refund'] });
    await AuthService.createUser({ workspaceId: WS, username: 'refunder', fullName: 'R', pin: '7310', roleId: role.id });
    expect(await AuthService.verifyManagerPin('7310', WS)).toBe(true);

    await db.roles.update(role.id, { _deleted: true });

    expect(await AuthService.verifyManagerPin('7310', WS)).toBe(false);
  });
});

describe('accounts', () => {
  it('keeps usernames unique and PINs strong, and allows a PIN-only account', async () => {
    await expect(addUser('OWNER', 'Cashier')).rejects.toMatchObject({ code: 'USERNAME_TAKEN' });
    const base = { workspaceId: WS, fullName: 'X', roleId: await roleId('Cashier') };
    for (const pin of ['1111', '1234']) {
      await expect(AuthService.createUser({ ...base, username: 'weak', pin })).rejects.toMatchObject({ code: 'PIN_WEAK' });
    }
    await expect(AuthService.createUser({ ...base, username: 'nothing' })).rejects.toMatchObject({ code: 'SECRET_REQUIRED' });
    await AuthService.createUser({ ...base, username: 'pinonly', pin: '730194' });
    expect(await AuthService.loginWithPin('pinonly', '730194')).not.toBeNull();
    expect(await AuthService.loginWithPassword('pinonly', '')).toBeNull();
  });

  it('clears an emptied rate and email', async () => {
    const user = await addUser('cashier', 'Cashier');
    await AuthService.updateUser(user.id, { hourlyRate: 7, email: 'a@b.co' });
    await AuthService.updateUser(user.id, { hourlyRate: null, email: null });
    const stored = await db.users.get(user.id);
    expect(stored?.hourly_rate).toBeUndefined();
    expect(stored?.email).toBeUndefined();
  });

  it('moves an older account to users with the same id, PIN and role', async () => {
    await addCashier({ role: 'manager' });
    const user = await AuthService.moveCashierToUser('c1', { workspaceId: WS });
    expect(user).toMatchObject({ id: 'c1', username: 'till', role_id: await roleId('Manager') });
    expect(await db.cashiers.get('c1')).toMatchObject({ is_active: false, _deleted: true });
    expect(await AuthService.loginWithPin('till', '5930')).toMatchObject({ user: { id: 'c1' } });
  });

  it('asks for another username when a user already has it', async () => {
    await addCashier({ username: 'owner' });
    await expect(AuthService.moveCashierToUser('c1', { workspaceId: WS })).rejects.toMatchObject({ code: 'USERNAME_TAKEN' });
    expect(await AuthService.moveCashierToUser('c1', { workspaceId: WS, username: 'owner2' })).toMatchObject({ username: 'owner2' });
  });

  it('signs a deactivated person out and applies a new role at once', async () => {
    const user = await addUser('cashier', 'Cashier');
    await useAuthStore.getState().login('cashier', '7310');
    await AuthService.updateUser(user.id, { roleId: await roleId('Manager') });
    await useAuthStore.getState().refreshPermissions();
    expect(useAuthStore.getState().hasPermission('pos.refund')).toBe(true);
    await AuthService.updateUser(user.id, { isActive: false });
    await useAuthStore.getState().refreshPermissions();
    expect(useAuthStore.getState().isAuthenticated).toBe(false);
  });
});

describe('roles', () => {
  it('keeps a role that is in use, built-in roles and unique names', async () => {
    const role = await AuthService.createRole({ workspaceId: WS, name: 'Seller', permissions: ['pos.sell', 'admin.users'] });
    expect(role.permissions).toEqual(['pos.sell']);
    await expect(AuthService.createRole({ workspaceId: WS, name: 'admin', permissions: [] })).rejects.toMatchObject({ code: 'ROLE_NAME_TAKEN' });
    await addUser('seller', 'Seller');
    await expect(AuthService.deleteRole(role.id)).rejects.toMatchObject({ code: 'ROLE_IN_USE' });
    await expect(AuthService.deleteRole(await roleId('Cashier'))).rejects.toMatchObject({ code: 'SYSTEM_ROLE' });
  });

  it('maps keys from the old role editor without granting them by itself', () => {
    expect(repairPermissions(['pos.access', 'admin.users', 'nonsense'])).toEqual({
      permissions: ['pos.sell', 'settings.users'],
      unknown: ['pos.access', 'admin.users', 'nonsense'],
    });
  });
});

describe('time clock', () => {
  it('adds a running break to the hours and never opens two shifts', async () => {
    const id = await ownerId();
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-02T08:00:00') });
    const results = await Promise.allSettled([TimeClockService.clockIn(id, WS), TimeClockService.clockIn(id, WS)]);
    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    vi.setSystemTime(new Date('2026-03-02T12:00:00'));
    await TimeClockService.startBreak(id);
    vi.setSystemTime(new Date('2026-03-02T12:20:00'));
    await TimeClockService.endBreak(id);
    await TimeClockService.startBreak(id);
    vi.setSystemTime(new Date('2026-03-02T12:30:00'));
    const entry = await TimeClockService.clockOut(id);
    expect(entry).toMatchObject({ break_minutes: 30, total_hours: 4 });
    expect(TimeClockService.runningBreak(entry.id)).toBeUndefined();
  });

  it('refuses a correction that ends before it starts', async () => {
    const id = await ownerId();
    const entry = await TimeClockService.clockIn(id, WS);
    await expect(TimeClockService.approveEntry(entry.id, id)).rejects.toThrow('ENTRY_OPEN');
    await expect(
      TimeClockService.updateEntry(entry.id, { clockIn: '2026-03-02T09:00:00.000Z', clockOut: '2026-03-02T08:00:00.000Z' }),
    ).rejects.toThrow('INVALID_TIMES');
  });
});

describe('setup', () => {
  it('stores VAT-inclusive prices in EUR and creates the first location', async () => {
    await db.delete();
    await db.open();
    await SetupService.runSetup({
      workspaceId: WS, businessName: 'Shop', address: 'Vitosha 1', vatNumber: 'BG1', adminUsername: 'owner',
      adminFullName: 'The Owner', adminPassword: owner.password, adminPin: owner.pin,
    });
    expect(await SetupService.getSettings(WS)).toMatchObject({ default_currency: 'EUR', default_tax_type: 'inclusive', vat_number: 'BG1' });
    expect((await db.locations.toArray()).map(l => l.address)).toEqual(['Vitosha 1']);
    expect((await db.users.toArray())[0].full_name).toBe('The Owner');
  });
});

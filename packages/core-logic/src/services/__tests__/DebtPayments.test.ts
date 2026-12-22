import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../../database/dexieDb';
import { DebtService } from '../DebtService';

const WORKSPACE = 'ws-1';

beforeEach(async () => {
  await Promise.all(db.tables.map((table) => table.clear()));
});

const open = (creditLimit = 0) => DebtService.createAccount({ workspaceId: WORKSPACE, customerId: 'c1', creditLimit });
const balance = async (id: string) => (await db.customer_debt_accounts.get(id))?.current_balance;

describe('DebtService with a real database', () => {
  it('books a payment on the account and in the drawer', async () => {
    const account = await open();
    await DebtService.addCharge({ accountId: account.id, amount: 50, notes: 'Old notebook', userId: 'u1' });

    await DebtService.takePayment({ accountId: account.id, amount: 20.1, method: 'cash', userId: 'u1' });

    expect(await balance(account.id)).toBe(29.9);
    expect(await db.cash_transactions.toArray()).toMatchObject([{ type: 'pay_in', source: 'debt', method: 'cash', amount: 20.1, user_id: 'u1' }]);
  });

  it('refuses to take more than is owed, or less than a cent', async () => {
    const account = await open();
    await DebtService.addCharge({ accountId: account.id, amount: 10, notes: 'x', userId: 'u1' });

    await expect(DebtService.takePayment({ accountId: account.id, amount: 10.01, method: 'card', userId: 'u1' })).rejects.toThrow('PAYMENT_EXCEEDS_BALANCE');
    await expect(DebtService.takePayment({ accountId: account.id, amount: 0.001, method: 'card', userId: 'u1' })).rejects.toThrow('AMOUNT_MUST_BE_POSITIVE');
    expect(await balance(account.id)).toBe(10);
    expect(await db.cash_transactions.count()).toBe(0);
  });

  it('lets a suspended account pay but not borrow', async () => {
    const account = await open();
    await DebtService.addCharge({ accountId: account.id, amount: 10, notes: 'x', userId: 'u1' });
    await DebtService.suspendAccount(account.id);

    await expect(DebtService.addCharge({ accountId: account.id, amount: 1, notes: 'y', userId: 'u1' })).rejects.toThrow('ACCOUNT_NOT_ACTIVE');
    await DebtService.takePayment({ accountId: account.id, amount: 10, method: 'cash', userId: 'u1' });
    expect(await balance(account.id)).toBe(0);
  });

  it('rejects a negative credit limit', async () => {
    await expect(open(-50)).rejects.toThrow('INVALID_LIMIT');
    const account = await open();
    await expect(DebtService.updateCreditLimit(account.id, -1)).rejects.toThrow('INVALID_LIMIT');
  });

  it('opens one account when two requests race', async () => {
    const results = await Promise.allSettled([open(), open()]);

    expect(results.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r): r is PromiseRejectedResult => r.status === 'rejected').map(r => (r.reason as Error).message))
      .toEqual(['ACCOUNT_EXISTS']);
    expect(await db.customer_debt_accounts.count()).toBe(1);
  });

  it('keeps a closed account closed', async () => {
    const account = await open();
    await DebtService.closeAccount(account.id);

    await expect(DebtService.reactivateAccount(account.id)).rejects.toThrow('ACCOUNT_NOT_ACTIVE');
    await expect(DebtService.suspendAccount(account.id)).rejects.toThrow('ACCOUNT_NOT_ACTIVE');

    expect((await db.customer_debt_accounts.get(account.id))?.status).toBe('closed');
  });
});

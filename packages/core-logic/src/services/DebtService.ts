import { db, LocalCustomerDebtAccount, LocalDebtTransaction } from '../database/dexieDb';
import type { CustomerDebtAccount, DebtTransaction, DebtTransactionType } from '../types';
import { roundMoney } from '../utils/money';
import { DrawerService } from './DrawerService';

/** A limit of 0 means no limit */
const checkedLimit = (limit: number) => {
  const rounded = roundMoney(limit);
  if (!(rounded >= 0)) throw new Error('INVALID_LIMIT');
  return rounded;
};

const ledger = () => [db.customer_debt_accounts, db.debt_transactions];

export const DebtService = {
  async createAccount(data: {
    workspaceId: string;
    customerId: string;
    creditLimit?: number;
  }): Promise<CustomerDebtAccount> {
    const creditLimit = checkedLimit(data.creditLimit ?? 0);

    // Checked and added in one transaction, so two requests cannot open two accounts
    return db.transaction('rw', db.customer_debt_accounts, async () => {
      const existing = await db.customer_debt_accounts
        .where('customer_id')
        .equals(data.customerId)
        .filter(a => a.workspace_id === data.workspaceId && a.status !== 'closed')
        .first();

      if (existing) throw new Error('ACCOUNT_EXISTS');

      const now = new Date().toISOString();
      const account: LocalCustomerDebtAccount = {
        id: crypto.randomUUID(),
        workspace_id: data.workspaceId,
        customer_id: data.customerId,
        credit_limit: creditLimit,
        current_balance: 0,
        is_active: true,
        status: 'active',
        created_at: now,
        updated_at: now,
        _synced: false,
        _dirty: true,
      };

      await db.customer_debt_accounts.add(account);
      return account;
    });
  },

  async getAccount(accountId: string): Promise<CustomerDebtAccount | undefined> {
    return db.customer_debt_accounts.get(accountId);
  },

  async getAccountByCustomer(customerId: string, workspaceId: string): Promise<CustomerDebtAccount | undefined> {
    return db.customer_debt_accounts
      .where('customer_id')
      .equals(customerId)
      .filter(a => a.workspace_id === workspaceId && a.status !== 'closed')
      .first();
  },

  async getAllAccounts(workspaceId: string): Promise<CustomerDebtAccount[]> {
    return db.customer_debt_accounts
      .where('workspace_id')
      .equals(workspaceId)
      .filter(a => a.status !== 'closed')
      .toArray();
  },

  /**
   * One line of the ledger and the new balance. It writes two records, so call it inside a
   * transaction: takePayment and addCharge do that.
   */
  async recordTransaction(data: {
    workspaceId: string;
    accountId: string;
    customerId: string;
    type: DebtTransactionType;
    amount: number;
    referenceId?: string;
    referenceType?: string;
    notes?: string;
    createdBy: string;
  }): Promise<DebtTransaction> {
    const amount = roundMoney(data.amount);
    if (!(amount > 0)) throw new Error('AMOUNT_MUST_BE_POSITIVE');

    const account = await db.customer_debt_accounts.get(data.accountId);
    if (!account) throw new Error('ACCOUNT_NOT_FOUND');

    // A charge adds debt, everything else takes it away
    const adds = data.type === 'charge' || data.type === 'interest';
    // A suspended account cannot borrow more, but can still be paid off
    if (account.status === 'closed' || (adds && account.status !== 'active')) throw new Error('ACCOUNT_NOT_ACTIVE');

    const signedAmount = adds ? amount : -amount;
    const newBalance = roundMoney(account.current_balance + signedAmount);
    if (!adds && newBalance < 0) throw new Error('PAYMENT_EXCEEDS_BALANCE');
    if (adds && account.credit_limit > 0 && newBalance > account.credit_limit) throw new Error('CREDIT_LIMIT_EXCEEDED');

    const now = new Date().toISOString();

    const transaction: LocalDebtTransaction = {
      id: crypto.randomUUID(),
      workspace_id: data.workspaceId,
      account_id: data.accountId,
      customer_id: data.customerId,
      type: data.type,
      amount: signedAmount,
      balance_after: newBalance,
      reference_id: data.referenceId,
      reference_type: data.referenceType,
      notes: data.notes,
      created_by: data.createdBy,
      created_at: now,
      _synced: false,
      _dirty: true,
    };

    await db.debt_transactions.add(transaction);
    await db.customer_debt_accounts.update(data.accountId, {
      current_balance: newBalance,
      last_transaction_at: now,
      updated_at: now,
      _synced: false,
      _dirty: true,
    });

    return transaction;
  },

  /** Money the customer pays back: the ledger line and the drawer movement, together. */
  async takePayment(data: {
    accountId: string;
    amount: number;
    method: 'cash' | 'card';
    notes?: string;
    userId: string;
    /** Shown beside the movement in the drawer list */
    reason?: string;
  }): Promise<DebtTransaction> {
    return db.transaction('rw', [...ledger(), ...DrawerService.tables], async () => {
      const account = await db.customer_debt_accounts.get(data.accountId);
      if (!account) throw new Error('ACCOUNT_NOT_FOUND');
      const transaction = await this.recordTransaction({
        workspaceId: account.workspace_id,
        accountId: account.id,
        customerId: account.customer_id,
        type: 'payment',
        amount: data.amount,
        notes: data.notes,
        createdBy: data.userId,
      });
      await DrawerService.recordMovement({
        workspaceId: account.workspace_id,
        type: 'pay_in',
        source: 'debt',
        method: data.method,
        amount: -transaction.amount,
        reason: data.reason,
        referenceId: transaction.id,
        userId: data.userId,
      });
      return transaction;
    });
  },

  /** Debt that did not come from a sale at the register, such as a balance from the old notebook. */
  async addCharge(data: { accountId: string; amount: number; notes: string; userId: string }): Promise<DebtTransaction> {
    return db.transaction('rw', ledger(), async () => {
      const account = await db.customer_debt_accounts.get(data.accountId);
      if (!account) throw new Error('ACCOUNT_NOT_FOUND');
      return this.recordTransaction({
        workspaceId: account.workspace_id,
        accountId: account.id,
        customerId: account.customer_id,
        type: 'charge',
        amount: data.amount,
        notes: data.notes,
        referenceType: 'manual',
        createdBy: data.userId,
      });
    });
  },

  /** Newest first */
  async getTransactions(accountId: string): Promise<DebtTransaction[]> {
    const rows = await db.debt_transactions.where('account_id').equals(accountId).toArray();
    return rows.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''));
  },

  async getBalance(accountId: string): Promise<number> {
    const account = await db.customer_debt_accounts.get(accountId);
    return account?.current_balance ?? 0;
  },

  async suspendAccount(accountId: string): Promise<void> {
    await db.transaction('rw', db.customer_debt_accounts, async () => {
      // A closed account stays closed: its ledger is settled
      if ((await db.customer_debt_accounts.get(accountId))?.status === 'closed') throw new Error('ACCOUNT_NOT_ACTIVE');
      await db.customer_debt_accounts.update(accountId, {
        status: 'suspended',
        is_active: false,
        updated_at: new Date().toISOString(),
        _synced: false,
        _dirty: true,
      });
    });
  },

  async reactivateAccount(accountId: string): Promise<void> {
    await db.transaction('rw', db.customer_debt_accounts, async () => {
      if ((await db.customer_debt_accounts.get(accountId))?.status === 'closed') throw new Error('ACCOUNT_NOT_ACTIVE');
      await db.customer_debt_accounts.update(accountId, {
        status: 'active',
        is_active: true,
        updated_at: new Date().toISOString(),
        _synced: false,
        _dirty: true,
      });
    });
  },

  async closeAccount(accountId: string): Promise<void> {
    await db.transaction('rw', db.customer_debt_accounts, async () => {
      const account = await db.customer_debt_accounts.get(accountId);
      if (!account) throw new Error('ACCOUNT_NOT_FOUND');
      if (roundMoney(account.current_balance) !== 0) throw new Error('BALANCE_NOT_ZERO');

      await db.customer_debt_accounts.update(accountId, {
        status: 'closed',
        is_active: false,
        updated_at: new Date().toISOString(),
        _synced: false,
        _dirty: true,
      });
    });
  },

  async updateCreditLimit(accountId: string, newLimit: number): Promise<void> {
    await db.customer_debt_accounts.update(accountId, {
      credit_limit: checkedLimit(newLimit),
      updated_at: new Date().toISOString(),
      _synced: false,
      _dirty: true,
    });
  },
};

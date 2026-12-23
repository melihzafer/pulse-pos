import { db, roundMoney, sumMoney, useCartStore, type Customer, type CustomerDebtAccount, type LocalCustomer, giftCardRefunds } from '@pulse/core-logic';
import { locale } from '../../lib/format';

export interface SalesFigures {
  visits: number;
  /** Goods bought, less refunds. Gift cards count when they are spent, not when bought. */
  spent: number;
  lastVisit?: string;
}

export type CustomerRow = SalesFigures & {
  customer: LocalCustomer;
  account?: CustomerDebtAccount;
  owes: number;
};

const NO_SALES: SalesFigures = { visits: 0, spent: 0 };

/** A phone number as typed, without the spaces and punctuation people add */
export const bareNumber = (text: string) => text.replace(/[\s\-().\/]/g, '');

const fold = (text: string) => text.toLocaleLowerCase(locale());

export function matchesCustomer(customer: Customer, query: string): boolean {
  const text = fold(query.trim());
  if (!text) return true;
  if (fold(`${customer.name} ${customer.email ?? ''}`).includes(text)) return true;
  const typed = bareNumber(text);
  if (!/^\+?\d+$/.test(typed)) return false;
  const phone = bareNumber(customer.phone ?? '');
  // 0888... finds a number saved as +359888...
  return phone.includes(typed) || (typed.startsWith('0') && typed.length >= 5 && phone.includes(typed.slice(1)));
}

export function samePhone(a: string, b: string): boolean {
  const [x, y] = [bareNumber(a), bareNumber(b)];
  return Boolean(x) && (x === y || (x.length >= 9 && y.length >= 9 && x.slice(-9) === y.slice(-9)));
}

export const liveCustomers = (workspaceId: string) =>
  db.customers.where('workspace_id').equals(workspaceId).filter((c) => !c._deleted).toArray();

/** Worked out from the sales themselves, so the figures always agree with the history under them */
export async function salesFigures(workspaceId: string): Promise<Map<string, SalesFigures>> {
  const figures = new Map<string, SalesFigures>();
  // Money given back for gift cards was never counted as spent
  const returns = await db.returns.where('workspace_id').equals(workspaceId).filter((r) => !r._deleted && r.status === 'completed').toArray();
  const cardBack = await giftCardRefunds(returns.map((r) => r.id));
  const bySale = new Map<string, number>();
  for (const r of returns) bySale.set(r.original_sale_id, (bySale.get(r.original_sale_id) ?? 0) + (cardBack.get(r.id) ?? 0));
  await db.sales.where('workspace_id').equals(workspaceId).each((sale) => {
    if (!sale.customer_id || sale.status === 'void') return;
    const giftCards = sumMoney((sale.items ?? []).filter((i) => i.gift_card_number).map((i) => i.price_snapshot * i.quantity));
    const before = figures.get(sale.customer_id) ?? NO_SALES;
    figures.set(sale.customer_id, {
      visits: before.visits + 1,
      spent: roundMoney(before.spent + sale.total_amount - giftCards - (sale.refunded_amount ?? 0) + (bySale.get(sale.id) ?? 0)),
      lastVisit: sale.created_at && sale.created_at > (before.lastVisit ?? '') ? sale.created_at : before.lastVisit,
    });
  });
  return figures;
}

/** The open debt account of every customer who has one */
export async function accountsByCustomer(workspaceId: string): Promise<Map<string, CustomerDebtAccount>> {
  const accounts = await db.customer_debt_accounts.where('workspace_id').equals(workspaceId).filter((a) => a.status !== 'closed').toArray();
  return new Map(accounts.map((a) => [a.customer_id, a]));
}

export async function loadCustomerRows(workspaceId: string): Promise<CustomerRow[]> {
  const [customers, figures, accounts] = await Promise.all([liveCustomers(workspaceId), salesFigures(workspaceId), accountsByCustomer(workspaceId)]);
  return customers.map((customer) => {
    const account = accounts.get(customer.id);
    return { customer, account, owes: account?.current_balance ?? 0, ...(figures.get(customer.id) ?? NO_SALES) };
  });
}

export interface CustomerFields {
  name: string;
  phone?: string;
  email?: string;
}

const clean = ({ name, phone, email }: CustomerFields) => ({
  name: name.trim(),
  phone: phone?.trim() || undefined,
  email: email?.trim() || undefined,
});

/** The register holds a copy of the chosen customer, which goes stale when the record changes */
async function refreshCartCustomer(id: string): Promise<void> {
  if (useCartStore.getState().customer?.id !== id) return;
  const fresh = await db.customers.get(id);
  const { customer, setCustomer } = useCartStore.getState();
  if (customer?.id === id) setCustomer(fresh && !fresh._deleted ? fresh : null);
}

export async function createCustomer(workspaceId: string, fields: CustomerFields): Promise<LocalCustomer> {
  const now = new Date().toISOString();
  const customer: LocalCustomer = {
    id: crypto.randomUUID(),
    workspace_id: workspaceId,
    ...clean(fields),
    points: 0,
    tier: 'bronze',
    total_spent: 0,
    visit_count: 0,
    tags: [],
    credit_balance: 0,
    created_at: now,
    updated_at: now,
    _synced: false,
    _dirty: true,
  };
  await db.customers.add(customer);
  return customer;
}

export async function updateCustomer(id: string, fields: CustomerFields): Promise<void> {
  await db.customers.update(id, { ...clean(fields), updated_at: new Date().toISOString(), _synced: false, _dirty: true });
  await refreshCartCustomer(id);
}

export async function saveNotes(id: string, notes: string): Promise<void> {
  await db.customers.update(id, { notes: notes.trim(), updated_at: new Date().toISOString(), _synced: false, _dirty: true });
  await refreshCartCustomer(id);
}

export type DeleteBlock = { reason: 'debt'; amount: number } | { reason: 'layaway' };

/** Soft delete. Refused while the customer owes money or has goods on layaway. */
export async function deleteCustomer(id: string): Promise<DeleteBlock | null> {
  const block = await db.transaction('rw', db.customers, db.customer_debt_accounts, db.layaway_orders, async (): Promise<DeleteBlock | null> => {
    const accounts = await db.customer_debt_accounts.where('customer_id').equals(id).filter((a) => a.status !== 'closed').toArray();
    const owed = sumMoney(accounts.map((a) => a.current_balance));
    if (owed > 0) return { reason: 'debt', amount: owed };
    const open = await db.layaway_orders.where('customer_id').equals(id).filter((o) => !o._deleted && o.status === 'active').count();
    if (open > 0) return { reason: 'layaway' };

    const now = new Date().toISOString();
    for (const account of accounts) {
      await db.customer_debt_accounts.update(account.id, { status: 'closed', is_active: false, updated_at: now, _synced: false, _dirty: true });
    }
    await db.customers.update(id, { _deleted: true, updated_at: now, _synced: false, _dirty: true });
    return null;
  });
  if (!block) await refreshCartCustomer(id);
  return block;
}

/** Adds store credit the customer can spend at the register. Returns the new balance. */
export async function giveStoreCredit(customerId: string, amount: number, reason: string, userId: string): Promise<number> {
  const value = roundMoney(amount);
  if (!(value > 0)) throw new Error('INVALID_AMOUNT');
  const balance = await db.transaction('rw', db.customers, db.credit_transactions, async () => {
    const customer = await db.customers.get(customerId);
    if (!customer || customer._deleted) throw new Error('CUSTOMER_NOT_FOUND');
    const balance = roundMoney((customer.credit_balance ?? 0) + value);
    const now = new Date().toISOString();
    await db.credit_transactions.add({
      id: crypto.randomUUID(),
      workspace_id: customer.workspace_id,
      customer_id: customerId,
      type: 'issued',
      amount: value,
      balance_after: balance,
      reason: reason.trim(),
      created_by: userId,
      created_at: now,
      _synced: false,
    });
    await db.customers.update(customerId, { credit_balance: balance, updated_at: now, _synced: false, _dirty: true });
    return balance;
  });
  await refreshCartCustomer(customerId);
  return balance;
}

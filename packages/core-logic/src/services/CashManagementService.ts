import { db, LocalCashSession, LocalCashMovement } from '../database/dexieDb';
import type { CashSession, CashMovement, CashMovementType } from '../types';

export const CashManagementService = {
  /**
   * Open a new cash session
   */
  async openSession(data: {
    workspaceId: string;
    locationId?: string;
    userId: string;
    openingAmount: number;
  }): Promise<CashSession> {
    // Check for existing open session
    const existing = await this.getOpenSession(data.userId, data.locationId);
    if (existing) {
      throw new Error('User already has an open cash session. Please close it first.');
    }

    const now = new Date().toISOString();

    const session: LocalCashSession = {
      id: crypto.randomUUID(),
      workspace_id: data.workspaceId,
      location_id: data.locationId,
      user_id: data.userId,
      opening_amount: data.openingAmount,
      status: 'open',
      opened_at: now,
      _synced: false,
      _dirty: true,
    };

    await db.cash_sessions.add(session);
    return session;
  },

  /**
   * Find the currently open cash session for a user/location
   */
  async getOpenSession(
    userId: string,
    locationId?: string
  ): Promise<CashSession | undefined> {
    let query = db.cash_sessions
      .where('user_id')
      .equals(userId)
      .filter(s => s.status === 'open');

    if (locationId) {
      query = query.filter(s => s.location_id === locationId);
    }

    return await query.first();
  },

  /**
   * Record a cash movement in a session
   */
  async recordMovement(data: {
    sessionId: string;
    type: string;
    amount: number;
    referenceId?: string;
    reason?: string;
    userId: string;
  }): Promise<CashMovement> {
    const session = await db.cash_sessions.get(data.sessionId);
    if (!session) throw new Error('Cash session not found');
    if (session.status !== 'open') {
      throw new Error('Cannot record movements on a closed session.');
    }

    const movement: LocalCashMovement = {
      id: crypto.randomUUID(),
      session_id: data.sessionId,
      type: data.type as CashMovementType,
      amount: data.amount,
      reference_id: data.referenceId,
      reason: data.reason,
      user_id: data.userId,
      created_at: new Date().toISOString(),
      _synced: false,
      _dirty: true,
    };

    await db.cash_movements.add(movement);
    return movement;
  },

  /**
   * Record a sale movement
   */
  async recordSale(
    sessionId: string,
    amount: number,
    saleId: string,
    userId: string
  ): Promise<CashMovement> {
    return this.recordMovement({
      sessionId,
      type: 'sale',
      amount,
      referenceId: saleId,
      userId,
    });
  },

  /**
   * Record a refund movement
   */
  async recordRefund(
    sessionId: string,
    amount: number,
    returnId: string,
    userId: string
  ): Promise<CashMovement> {
    return this.recordMovement({
      sessionId,
      type: 'refund',
      amount,
      referenceId: returnId,
      userId,
    });
  },

  /**
   * Record a payout movement
   */
  async recordPayout(
    sessionId: string,
    amount: number,
    reason: string,
    userId: string
  ): Promise<CashMovement> {
    return this.recordMovement({
      sessionId,
      type: 'payout',
      amount,
      reason,
      userId,
    });
  },

  /**
   * Record a safe drop movement
   */
  async recordDrop(
    sessionId: string,
    amount: number,
    reason: string,
    userId: string
  ): Promise<CashMovement> {
    return this.recordMovement({
      sessionId,
      type: 'drop',
      amount,
      reason,
      userId,
    });
  },

  /**
   * Close a cash session and calculate discrepancy
   */
  async closeSession(
    sessionId: string,
    closingAmount: number
  ): Promise<void> {
    const session = await db.cash_sessions.get(sessionId);
    if (!session) throw new Error('Cash session not found');
    if (session.status !== 'open') {
      throw new Error('Session is not open.');
    }

    const summary = await this.getSessionSummary(sessionId);
    const expectedAmount = summary.expectedAmount;
    const discrepancy = closingAmount - expectedAmount;

    await db.cash_sessions.update(sessionId, {
      closing_amount: closingAmount,
      expected_amount: Math.round(expectedAmount * 100) / 100,
      discrepancy: Math.round(discrepancy * 100) / 100,
      status: 'closed',
      closed_at: new Date().toISOString(),
      _dirty: true,
      _synced: false,
    });
  },

  /**
   * Reconcile a closed session
   */
  async reconcileSession(
    sessionId: string,
    reconciledBy: string,
    notes?: string
  ): Promise<void> {
    const session = await db.cash_sessions.get(sessionId);
    if (!session) throw new Error('Cash session not found');
    if (session.status !== 'closed') {
      throw new Error('Only closed sessions can be reconciled.');
    }

    await db.cash_sessions.update(sessionId, {
      status: 'reconciled',
      reconciled_by: reconciledBy,
      notes,
      _dirty: true,
      _synced: false,
    });
  },

  /**
   * Get all cash movements for a session
   */
  async getSessionMovements(sessionId: string): Promise<CashMovement[]> {
    return await db.cash_movements
      .where('session_id')
      .equals(sessionId)
      .toArray();
  },

  /**
   * Get aggregated summary for a session
   */
  async getSessionSummary(sessionId: string): Promise<{
    openingAmount: number;
    totalSales: number;
    totalRefunds: number;
    totalPayouts: number;
    totalDrops: number;
    expectedAmount: number;
    closingAmount: number | undefined;
    discrepancy: number | undefined;
  }> {
    const session = await db.cash_sessions.get(sessionId);
    if (!session) throw new Error('Cash session not found');

    const movements = await this.getSessionMovements(sessionId);

    const totalSales = movements
      .filter(m => m.type === 'sale')
      .reduce((sum, m) => sum + m.amount, 0);

    const totalRefunds = movements
      .filter(m => m.type === 'refund')
      .reduce((sum, m) => sum + m.amount, 0);

    const totalPayouts = movements
      .filter(m => m.type === 'payout')
      .reduce((sum, m) => sum + m.amount, 0);

    const totalDrops = movements
      .filter(m => m.type === 'drop')
      .reduce((sum, m) => sum + m.amount, 0);

    const expectedAmount =
      session.opening_amount + totalSales - totalRefunds - totalPayouts - totalDrops;

    return {
      openingAmount: session.opening_amount,
      totalSales,
      totalRefunds,
      totalPayouts,
      totalDrops,
      expectedAmount: Math.round(expectedAmount * 100) / 100,
      closingAmount: session.closing_amount,
      discrepancy: session.discrepancy,
    };
  },

  /**
   * Get sessions for a workspace with optional filters
   */
  async getSessionsByWorkspace(
    workspaceId: string,
    options?: { status?: string; startDate?: string; endDate?: string }
  ): Promise<CashSession[]> {
    let sessions = await db.cash_sessions
      .where('workspace_id')
      .equals(workspaceId)
      .toArray();

    if (options?.status) {
      sessions = sessions.filter(s => s.status === options.status);
    }
    if (options?.startDate) {
      sessions = sessions.filter(s => s.opened_at >= options.startDate!);
    }
    if (options?.endDate) {
      sessions = sessions.filter(s => s.opened_at <= options.endDate!);
    }

    sessions.sort((a, b) =>
      new Date(b.opened_at).getTime() - new Date(a.opened_at).getTime()
    );

    return sessions;
  },
};

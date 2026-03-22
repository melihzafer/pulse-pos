import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../../database/dexieDb', () => ({
  db: {
    cash_sessions: {
      where: vi.fn(),
      get: vi.fn(),
      add: vi.fn(),
      update: vi.fn(),
    },
    cash_movements: {
      where: vi.fn(),
      add: vi.fn(),
    },
  },
}));

import { CashManagementService } from '../CashManagementService';
import { db } from '../../database/dexieDb';

const cashSessions = db.cash_sessions as any;
const cashMovements = db.cash_movements as any;

/** Builds a chainable mock that supports recursive .filter().filter().first() */
function createFilterableResult(data: any[]) {
  return {
    filter: vi.fn().mockImplementation((fn: any) =>
      createFilterableResult(data.filter(fn)),
    ),
    first: vi.fn().mockResolvedValue(data[0]),
    toArray: vi.fn().mockResolvedValue(data),
    count: vi.fn().mockResolvedValue(data.length),
  };
}

describe('CashManagementService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('openSession', () => {
    it('creates a session with status=open', async () => {
      cashSessions.where.mockReturnValue({
        equals: vi.fn().mockReturnValue(createFilterableResult([])),
      });
      cashSessions.add.mockResolvedValue('session-id');

      const result = await CashManagementService.openSession({
        workspaceId: 'ws-1',
        userId: 'user-1',
        openingAmount: 100,
      });

      expect(result.status).toBe('open');
      expect(result.opening_amount).toBe(100);
      expect(result.user_id).toBe('user-1');
      expect(result.workspace_id).toBe('ws-1');
      expect(cashSessions.add).toHaveBeenCalledOnce();
    });

    it('throws when user already has an open session', async () => {
      const existing = { id: 'sess-1', status: 'open', user_id: 'user-1' };
      cashSessions.where.mockReturnValue({
        equals: vi.fn().mockReturnValue(createFilterableResult([existing])),
      });

      await expect(
        CashManagementService.openSession({
          workspaceId: 'ws-1',
          userId: 'user-1',
          openingAmount: 100,
        }),
      ).rejects.toThrow('User already has an open cash session');
    });
  });

  describe('recordMovement', () => {
    it('adds a movement', async () => {
      cashSessions.get.mockResolvedValue({ id: 'sess-1', status: 'open' });
      cashMovements.add.mockResolvedValue('mov-id');

      const result = await CashManagementService.recordMovement({
        sessionId: 'sess-1',
        type: 'sale',
        amount: 50,
        userId: 'user-1',
      });

      expect(result.type).toBe('sale');
      expect(result.amount).toBe(50);
      expect(result.session_id).toBe('sess-1');
      expect(cashMovements.add).toHaveBeenCalledOnce();
    });

    it('throws when session is closed', async () => {
      cashSessions.get.mockResolvedValue({ id: 'sess-1', status: 'closed' });

      await expect(
        CashManagementService.recordMovement({
          sessionId: 'sess-1',
          type: 'sale',
          amount: 50,
          userId: 'user-1',
        }),
      ).rejects.toThrow('Cannot record movements on a closed session');
    });
  });

  describe('closeSession', () => {
    it('calculates expected amount and discrepancy', async () => {
      const session = { id: 'sess-1', status: 'open', opening_amount: 100 };
      const movements = [
        { type: 'sale', amount: 200 },
        { type: 'sale', amount: 50 },
        { type: 'refund', amount: 30 },
        { type: 'payout', amount: 20 },
      ];

      cashSessions.get.mockResolvedValue(session);
      cashMovements.where.mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(movements),
        }),
      });
      cashSessions.update.mockResolvedValue(1);

      // expected = 100 + 250 - 30 - 20 = 300
      await CashManagementService.closeSession('sess-1', 295);

      expect(cashSessions.update).toHaveBeenCalledWith(
        'sess-1',
        expect.objectContaining({
          closing_amount: 295,
          expected_amount: 300,
          discrepancy: -5,
          status: 'closed',
        }),
      );
    });
  });

  describe('getSessionSummary', () => {
    it('aggregates movements correctly', async () => {
      const session = { id: 'sess-1', opening_amount: 100 };
      const movements = [
        { type: 'sale', amount: 200 },
        { type: 'sale', amount: 50 },
        { type: 'refund', amount: 30 },
        { type: 'payout', amount: 20 },
        { type: 'drop', amount: 10 },
      ];

      cashSessions.get.mockResolvedValue(session);
      cashMovements.where.mockReturnValue({
        equals: vi.fn().mockReturnValue({
          toArray: vi.fn().mockResolvedValue(movements),
        }),
      });

      const summary = await CashManagementService.getSessionSummary('sess-1');

      expect(summary.openingAmount).toBe(100);
      expect(summary.totalSales).toBe(250);
      expect(summary.totalRefunds).toBe(30);
      expect(summary.totalPayouts).toBe(20);
      expect(summary.totalDrops).toBe(10);
      // expected = 100 + 250 - 30 - 20 - 10 = 290
      expect(summary.expectedAmount).toBe(290);
    });
  });
});

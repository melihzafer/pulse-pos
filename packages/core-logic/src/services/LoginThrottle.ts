import { db } from '../database/dexieDb';

/**
 * Slows down guessing. A 4-digit PIN has only 10,000 values, so a strong hash is
 * not enough on its own. State is stored on the device and survives a restart.
 */
const FREE_ATTEMPTS = 5;
const BASE_LOCK_MS = 30_000;
const MAX_LOCK_MS = 15 * 60_000;

export class LoginLockedError extends Error {
  constructor(public readonly retryAt: number) {
    super('Too many failed attempts');
    this.name = 'LoginLockedError';
  }

  get secondsLeft(): number {
    return Math.max(1, Math.ceil((this.retryAt - Date.now()) / 1000));
  }
}

export const LoginThrottle = {
  /**
   * Counts the attempt before the check runs, so parallel guesses cannot slip through.
   * Throws LoginLockedError while the key is locked.
   */
  async begin(key: string): Promise<void> {
    await db.transaction('rw', db.login_throttle, async () => {
      const now = Date.now();
      const state = await db.login_throttle.get(key);
      if (state && state.locked_until > now) throw new LoginLockedError(state.locked_until);

      const failures = (state?.failures ?? 0) + 1;
      const lockMs =
        failures < FREE_ATTEMPTS
          ? 0
          : Math.min(BASE_LOCK_MS * 2 ** (failures - FREE_ATTEMPTS), MAX_LOCK_MS);
      await db.login_throttle.put({ id: key, failures, locked_until: lockMs ? now + lockMs : 0 });
    });
  },

  async succeed(key: string): Promise<void> {
    await db.login_throttle.delete(key);
  },
};

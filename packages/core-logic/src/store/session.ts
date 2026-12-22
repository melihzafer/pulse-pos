import { AuthService } from '../services/AuthService';
import type { ActivityLogAction } from '../types';
import { useAuthStore } from './authStore';

export interface Person {
  id: string;
  name: string;
}

const personOf = ({ currentUser, currentCashier }: ReturnType<typeof useAuthStore.getState>): Person | null => {
  const account = currentUser ?? currentCashier;
  return account ? { id: account.id, name: account.full_name || account.username } : null;
};

/** Who is signed in, from either kind of account. For code outside of React. */
export const signedInPerson = () => personOf(useAuthStore.getState());

/** Who is signed in, for components */
export const usePerson = (): Person | null => {
  const id = useAuthStore((s) => personOf(s)?.id);
  const name = useAuthStore((s) => personOf(s)?.name);
  return id ? { id, name: name ?? '' } : null;
};

/**
 * Writes a line to the activity log for the signed-in person. Call it after the change
 * was saved. It never throws: a missing log line must not undo real work.
 */
export async function logActivity(
  action: ActivityLogAction,
  entityType: string,
  details: string,
  entityId?: string,
): Promise<void> {
  const { currentUser, currentCashier } = useAuthStore.getState();
  const account = currentUser ?? currentCashier;
  if (!account) return;
  try {
    await AuthService.logActivity(account.workspace_id, account.id, action, entityType, entityId, details);
  } catch (error) {
    console.error('Activity was not logged:', error);
  }
}

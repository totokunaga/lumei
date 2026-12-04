// What signing out of this device would lose (BR-ACC-04). Signing out
// (`useAuth`'s `signOut`) deletes the account's data from the device; synced
// data stays on the server.
import { database } from '@/db/client';
import { countPendingChanges } from '@/db/records';
import { requestSync } from '@/sync/scheduler';

/**
 * Tries to sync the changes the API hasn't confirmed, then counts the ones
 * that would still be lost by signing out now (BR-ACC-04, BR-OFF-04).
 * @returns The number of unsynced changes; 0 when none would be lost.
 */
export const syncBeforeSignOut = async (): Promise<number> => {
  if (countPendingChanges(database()) > 0) {
    await requestSync();
  }
  return countPendingChanges(database());
};

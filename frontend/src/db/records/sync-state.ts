// Whether the account's changes reached the API (BR-OFF-04).
import { and, count, eq, isNotNull } from 'drizzle-orm';

import type { Database } from '@/db/client';
import { syncedTables } from '@/db/schema';

/** Whether a record's latest change reached the API (BR-OFF-04). */
export type SyncState = 'synced' | 'pending' | 'failed';

/**
 * Works out whether a row's latest change reached the API (BR-OFF-04).
 * @returns `failed` when the API rejected it, `pending` until the next sync,
 *   and `synced` otherwise.
 */
export const syncStateOf = (row: { pending: boolean; syncError: string | null }): SyncState =>
  row.syncError !== null ? 'failed' : row.pending ? 'pending' : 'synced';

/**
 * Counts the changes the API hasn't confirmed yet, across every table
 * (BR-OFF-04), including the ones it rejected.
 * @returns The number of pending rows: 0 when everything is synced.
 */
export const countPendingChanges = (db: Database): number =>
  syncedTables.reduce(
    (total, table) =>
      total + (db.select({ n: count() }).from(table).where(eq(table.pending, true)).get()?.n ?? 0),
    0,
  );

/**
 * Counts the changes the API rejected, across every table (BR-OFF-04). They
 * stay on the device until the user changes them.
 * @returns The number of rejected rows.
 */
export const countFailedChanges = (db: Database): number =>
  syncedTables.reduce(
    (total, table) =>
      total +
      (db
        .select({ n: count() })
        .from(table)
        .where(and(eq(table.pending, true), isNotNull(table.syncError)))
        .get()?.n ?? 0),
    0,
  );

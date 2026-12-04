// The one way records are written: `write` runs a write in one transaction,
// and its writer sets every row's sync columns, so the sync engine uploads it
// (BR-OFF-03, BR-OFF-04), and screens update once it commits (BR-NFR-04).
import { type SQL, sql } from 'drizzle-orm';

import { notifyChange } from '@/db/changes';
import type { Database } from '@/db/client';
import { syncedTables } from '@/db/schema';

/** One of the synced tables, which every write goes to. */
type SyncedTable = (typeof syncedTables)[number];

/** The sync columns, which only a `Writer` sets. */
type SyncColumn = 'updatedAt' | 'deletedAt' | 'pending' | 'localRev' | 'syncError';

/** A row the user created, without its sync columns. */
type NewRecord<T extends SyncedTable> = Omit<T['$inferInsert'], SyncColumn>;

/** The user's changes to a row: any of its columns but the ID and the sync columns. */
type RecordChanges<T extends SyncedTable> = Partial<Omit<T['$inferInsert'], SyncColumn | 'id'>>;

/**
 * Returns the sync columns of a row the user just created.
 * @param now When the user made the change, in milliseconds since the epoch.
 * @returns `updatedAt` set to `now`, marked pending, at revision 1.
 */
const created = (now: number) => ({ updatedAt: now, pending: true, localRev: 1 });

/**
 * Returns the sync columns of a row the user changed: pending again, at the
 * next revision, and with any earlier rejection cleared, so it is pushed
 * again (see docs/architecture/offline-sync.md).
 * @param now When the user made the change, in milliseconds since the epoch.
 */
const changed = (table: SyncedTable, now: number) => ({
  updatedAt: now,
  pending: true,
  syncError: null,
  localRev: sql`${table.localRev} + 1`,
});

/**
 * A write's way to the account's records. Each row it inserts or changes
 * gets the sync columns, so the sync engine uploads it (BR-OFF-03, BR-OFF-04).
 */
interface Writer {
  /** The write's transaction, for the reads the write depends on. */
  db: Database;
  /**
   * Inserts rows the user created, pending at revision 1.
   * @param keepExisting Leaves a row whose ID is taken as it is, e.g. one
   *   another device created with the same derived ID.
   */
  insertRecord: <T extends SyncedTable>(
    table: T,
    rows: NewRecord<T> | NewRecord<T>[],
    options?: { keepExisting?: boolean },
  ) => void;
  /**
   * Changes rows: pending again, at the next revision, with any rejection
   * cleared, so they are pushed again.
   * @param where The rows to change; every row of the table when omitted.
   */
  updateRecord: <T extends SyncedTable>(table: T, changes: RecordChanges<T>, where?: SQL) => void;
  /**
   * Deletes rows, keeping each as a marker so the deletion syncs (BR-OFF-05).
   * @param where The rows to delete.
   */
  softDelete: (table: SyncedTable, where: SQL) => void;
}

/**
 * Runs a write in one transaction, so its reads and writes see one state and
 * a failure saves nothing. Screens showing records update straight away
 * (BR-DSH-04, BR-NFR-04): once it commits, it announces the change, if it
 * inserted or changed a row.
 * @param now When the user made the change, in milliseconds since the epoch.
 * @returns What `run` returns.
 * @throws What `run` throws, or if a write fails; nothing is saved then.
 */
export const write = <R>(db: Database, now: number, run: (writer: Writer) => R): R => {
  let written = 0;
  const result = db.transaction((tx) => {
    /** Changes rows, counting them. */
    const update = (table: SyncedTable, set: Record<string, unknown>, where?: SQL) => {
      written += tx
        .update(table)
        .set({ ...set, ...changed(table, now) })
        .where(where)
        .returning({ id: table.id })
        .all().length;
    };
    return run({
      db: tx,
      insertRecord: <T extends SyncedTable>(
        table: T,
        rows: NewRecord<T> | NewRecord<T>[],
        { keepExisting = false } = {},
      ) => {
        const values = (Array.isArray(rows) ? rows : [rows]).map((row) => ({
          ...row,
          ...created(now),
        }));
        if (values.length === 0) {
          return;
        }
        // A new record with its sync columns is a whole row, which TypeScript
        // can't see through `Omit` on a generic table.
        const insert = tx.insert(table).values(values as T['$inferInsert'][]);
        written += (keepExisting ? insert.onConflictDoNothing() : insert)
          .returning({ id: table.id })
          .all().length;
      },
      updateRecord: update,
      softDelete: (table, where) => update(table, { deletedAt: now }, where),
    });
  });
  if (written > 0) {
    notifyChange();
  }
  return result;
};

// Extra income (BR-INC-06): money that arrives unplanned on a day.
import { and, desc, eq, isNull } from 'drizzle-orm';

import type { Database } from '@/db/client';
import { extraIncomes } from '@/db/schema';
import type { IsoDate } from '@/domain/date';
import { expenseDate } from '@/domain/expense';
import type { Minor } from '@/domain/money';
import type { Period } from '@/domain/period';

import { datedIn } from './periods';
import { type SyncState, syncStateOf } from './sync-state';
import { write } from './write';

/** Extra income as the home screen lists it (BR-INC-06, BR-DSH-06). */
export interface ListedIncome {
  id: string;
  /** In minor units. */
  amount: Minor;
  date: IsoDate;
  /** When it arrived, in milliseconds since the epoch. */
  receivedAt: number;
  description: string | null;
  /** Whether the API has it (BR-OFF-04). */
  sync: SyncState;
}

/**
 * Reads the extra income dated in a range, newest first by when each arrived
 * (BR-DSH-06). Deleted ones are left out.
 * @returns The income, the latest first.
 */
export const readExtraIncomeIn = (db: Database, range: Period): ListedIncome[] =>
  db
    .select({
      id: extraIncomes.id,
      amount: extraIncomes.amount,
      date: extraIncomes.date,
      receivedAt: extraIncomes.receivedAt,
      description: extraIncomes.description,
      pending: extraIncomes.pending,
      syncError: extraIncomes.syncError,
    })
    .from(extraIncomes)
    .where(datedIn(extraIncomes, range))
    // IDs are UUIDv7s, so two incomes at the same moment list the later-recorded first.
    .orderBy(desc(extraIncomes.receivedAt), desc(extraIncomes.id))
    .all()
    .map(({ pending, syncError, ...income }) => ({
      ...income,
      sync: syncStateOf({ pending, syncError }),
    }));

/** What the user enters to record extra income (BR-INC-06). */
export interface NewExtraIncome {
  /** In minor units, greater than 0 (BR-EXP-08). */
  amount: Minor;
  /** When it arrived, in milliseconds since the epoch; not later than now (BR-EXP-02). */
  receivedAt: number;
  /** An optional description; null when empty. */
  description: string | null;
}

/** Extra income as the edit form shows it. */
export type StoredExtraIncome = typeof extraIncomes.$inferSelect;

/**
 * Saves new extra income, dated by the device's time zone at `receivedAt`,
 * and marks it pending for sync (BR-INC-06). Today's numbers update straight
 * away (BR-NFR-04).
 * @param id The new record's ID, from `newId()`.
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const addExtraIncome = (
  db: Database,
  income: NewExtraIncome,
  id: string,
  now: number,
): void =>
  write(db, now, (w) =>
    w.insertRecord(extraIncomes, { ...income, id, date: expenseDate(income.receivedAt) }),
  );

/**
 * Reads extra income to edit.
 * @returns It, or null if there is none with the ID, or it was deleted.
 */
export const readExtraIncome = (db: Database, id: string): StoredExtraIncome | null =>
  db
    .select()
    .from(extraIncomes)
    .where(and(eq(extraIncomes.id, id), isNull(extraIncomes.deletedAt)))
    .get() ?? null;

/**
 * Saves the user's changes to extra income (BR-INC-06). Its date follows a
 * changed `receivedAt`, which can move it to another period; otherwise it
 * keeps its date.
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const updateExtraIncome = (
  db: Database,
  id: string,
  income: NewExtraIncome,
  now: number,
): void =>
  write(db, now, (w) => {
    const stored = readExtraIncome(w.db, id);
    if (!stored) {
      return;
    }
    w.updateRecord(
      extraIncomes,
      {
        ...income,
        date:
          income.receivedAt === stored.receivedAt ? stored.date : expenseDate(income.receivedAt),
      },
      eq(extraIncomes.id, id),
    );
  });

/**
 * Deletes extra income, keeping a marker for sync (BR-INC-06, BR-OFF-05).
 * @param now When the user deleted it, in milliseconds since the epoch.
 * @returns It as it was, for `restoreExtraIncome`, or null if there is none.
 */
export const deleteExtraIncome = (
  db: Database,
  id: string,
  now: number,
): StoredExtraIncome | null =>
  write(db, now, (w) => {
    const stored = readExtraIncome(w.db, id);
    if (stored) {
      w.softDelete(extraIncomes, eq(extraIncomes.id, id));
    }
    return stored;
  });

/**
 * Undoes a deletion: saves the deleted income again as a new record, since
 * the deleted row can't come back (BR-OFF-05).
 * @param id The new record's ID, from `newId()`.
 * @param now When the user undid it, in milliseconds since the epoch.
 */
export const restoreExtraIncome = (
  db: Database,
  deleted: StoredExtraIncome,
  id: string,
  now: number,
): void =>
  write(db, now, (w) =>
    w.insertRecord(extraIncomes, {
      id,
      amount: deleted.amount,
      date: deleted.date,
      receivedAt: deleted.receivedAt,
      description: deleted.description,
    }),
  );

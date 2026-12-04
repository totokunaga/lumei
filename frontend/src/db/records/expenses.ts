// The user's expenses (BR-EXP-01 to BR-EXP-07).
import { and, desc, eq, isNull } from 'drizzle-orm';

import type { Database } from '@/db/client';
import { categories, expenses } from '@/db/schema';
import type { IsoDate } from '@/domain/date';
import { expenseDate } from '@/domain/expense';
import type { Minor } from '@/domain/money';
import type { Period } from '@/domain/period';

import { datedIn } from './periods';
import { type SyncState, syncStateOf } from './sync-state';
import { write } from './write';

/** An expense as the home screen lists it, with its category (BR-DSH-06). */
export interface ListedExpense {
  id: string;
  /** In minor units. */
  amount: Minor;
  date: IsoDate;
  /** When it happened, in milliseconds since the epoch. */
  spentAt: number;
  isBigPurchase: boolean;
  categoryId: string;
  categoryName: string;
  categoryEmoji: string;
  /**
   * Whether the API has it (BR-OFF-04): `synced`, `pending` until the next
   * sync, or `failed` when the API rejected it.
   */
  sync: SyncState;
}

/**
 * Reads the expenses dated in a range, newest first by when each happened,
 * deleted ones left out. Each has its category's name and emoji, null if the
 * device doesn't have the category yet, e.g. before a sync brings it.
 * @returns The rows, the latest first.
 */
export const readExpenseRows = (db: Database, range: Period) =>
  db
    .select({
      id: expenses.id,
      amount: expenses.amount,
      date: expenses.date,
      spentAt: expenses.spentAt,
      isBigPurchase: expenses.isBigPurchase,
      categoryId: expenses.categoryId,
      categoryName: categories.name,
      categoryEmoji: categories.emoji,
      pending: expenses.pending,
      syncError: expenses.syncError,
    })
    .from(expenses)
    .leftJoin(categories, eq(categories.id, expenses.categoryId))
    .where(datedIn(expenses, range))
    // IDs are UUIDv7s, so two expenses at the same moment list the later-recorded first.
    .orderBy(desc(expenses.spentAt), desc(expenses.id))
    .all();

/**
 * Keeps the expenses a list shows: those whose category the device has.
 * Expenses whose category was archived still show it (BR-CAT-03).
 * @returns Them, in the same order.
 */
export const listedExpenses = (rows: ReturnType<typeof readExpenseRows>): ListedExpense[] =>
  rows.flatMap(({ categoryName, categoryEmoji, pending, syncError, ...expense }) =>
    categoryName === null || categoryEmoji === null
      ? []
      : [{ ...expense, categoryName, categoryEmoji, sync: syncStateOf({ pending, syncError }) }],
  );

/**
 * Reads the expenses dated in a range, e.g. one day's, newest first by when
 * each happened (BR-DSH-06). Deleted ones are left out.
 * @returns The expenses, the latest first.
 */
export const readExpensesIn = (db: Database, range: Period): ListedExpense[] =>
  listedExpenses(readExpenseRows(db, range));

/** What the user enters to record an expense (BR-EXP-01, BR-EXP-02, BR-EXP-05). */
export interface NewExpense {
  /** In minor units, greater than 0 (BR-EXP-08). */
  amount: Minor;
  categoryId: string;
  /** When it happened, in milliseconds since the epoch; not later than now (BR-EXP-02). */
  spentAt: number;
  isBigPurchase: boolean;
  /** An optional description (BR-EXP-03); null or omitted when empty. */
  description?: string | null;
  /** Where it happened (BR-EXP-04); null or omitted without a location. */
  latitude?: number | null;
  longitude?: number | null;
}

/**
 * Saves a new expense, dated by the device's time zone at `spentAt`
 * (BR-EXP-02), and marks it pending for sync (BR-OFF-01). Screens showing
 * today's numbers update straight away (BR-NFR-04).
 * @param id The new expense's ID, from `newId()`.
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const addExpense = (db: Database, expense: NewExpense, id: string, now: number): void =>
  write(db, now, (w) =>
    w.insertRecord(expenses, { ...expense, id, date: expenseDate(expense.spentAt) }),
  );

/** An expense as the edit form shows it (BR-EXP-06). */
export type StoredExpense = typeof expenses.$inferSelect;

/**
 * Reads an expense to edit.
 * @returns The expense, or null if there is none with the ID, or it was deleted.
 */
export const readExpense = (db: Database, id: string): StoredExpense | null =>
  db
    .select()
    .from(expenses)
    .where(and(eq(expenses.id, id), isNull(expenses.deletedAt)))
    .get() ?? null;

/**
 * Saves the user's changes to an expense (BR-EXP-03, BR-EXP-05, BR-EXP-06).
 * Its date follows a changed `spentAt`, which can move it to another period
 * (BR-EXP-07); otherwise it keeps its date, even after a change of time zone.
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const updateExpense = (db: Database, id: string, expense: NewExpense, now: number): void =>
  write(db, now, (w) => {
    const stored = readExpense(w.db, id);
    if (!stored) {
      return;
    }
    w.updateRecord(
      expenses,
      {
        amount: expense.amount,
        categoryId: expense.categoryId,
        spentAt: expense.spentAt,
        isBigPurchase: expense.isBigPurchase,
        description: expense.description ?? null,
        latitude: expense.latitude ?? null,
        longitude: expense.longitude ?? null,
        date: expense.spentAt === stored.spentAt ? stored.date : expenseDate(expense.spentAt),
      },
      eq(expenses.id, id),
    );
  });

/**
 * Deletes an expense (BR-EXP-06). The row stays as a deletion marker, so the
 * deletion syncs and wins over edits on other devices (BR-OFF-05).
 * @param now When the user deleted it, in milliseconds since the epoch.
 * @returns The expense as it was, for `restoreExpense`, or null if there is none.
 */
export const deleteExpense = (db: Database, id: string, now: number): StoredExpense | null =>
  write(db, now, (w) => {
    const stored = readExpense(w.db, id);
    if (stored) {
      w.softDelete(expenses, eq(expenses.id, id));
    }
    return stored;
  });

/**
 * Undoes a deletion (BR-EXP-06): saves the deleted expense again, as a new
 * record. The deleted row can't come back, since a deletion always wins
 * (BR-OFF-05).
 * @param deleted The expense `deleteExpense` returned.
 * @param id The new record's ID, from `newId()`.
 * @param now When the user undid it, in milliseconds since the epoch.
 */
export const restoreExpense = (
  db: Database,
  deleted: StoredExpense,
  id: string,
  now: number,
): void =>
  write(db, now, (w) =>
    w.insertRecord(expenses, {
      id,
      amount: deleted.amount,
      categoryId: deleted.categoryId,
      date: deleted.date,
      spentAt: deleted.spentAt,
      isBigPurchase: deleted.isBigPurchase,
      description: deleted.description,
      latitude: deleted.latitude,
      longitude: deleted.longitude,
    }),
  );

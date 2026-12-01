// Deleting an expense (BR-EXP-06), extra income (BR-INC-06), a planned
// income item (BR-INC-01), or a fixed expense (BR-INC-02) with a few seconds
// to undo it, from its edit sheet or, for the first two, by swiping its row.
import * as Haptics from 'expo-haptics';

import { type Database, database } from '@/db/client';
import { newId } from '@/db/ids';
import {
  deleteExpense,
  deleteExtraIncome,
  deleteFixedExpense,
  deleteIncome,
  restoreExpense,
  restoreExtraIncome,
  restoreFixedExpense,
  restoreIncome,
} from '@/db/records';

import { offerUndo } from './undo-banner';

/**
 * Builds a function that deletes a record, with a haptic, and shows the undo
 * banner, which saves it again as a new record, since a deleted row can't
 * come back (BR-OFF-05).
 * @param remove Deletes the record and returns it as it was, or null if it was already gone.
 * @param restore Saves the deleted record again under a new ID.
 * @returns The function, taking the record's ID and what the banner says,
 *   e.g. "Expense deleted", and returning false if the deletion couldn't be
 *   saved; nothing changed then.
 */
const withUndo =
  <T>(
    remove: (db: Database, id: string, now: number) => T | null,
    restore: (db: Database, deleted: T, id: string, now: number) => void,
  ) =>
  (id: string, message: string): boolean => {
    let deleted: T | null;
    try {
      deleted = remove(database(), id, Date.now());
    } catch {
      return false;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (deleted !== null) {
      const restorable = deleted;
      offerUndo({ message, undo: () => restore(database(), restorable, newId(), Date.now()) });
    }
    return true;
  };

/** Deletes an expense with a few seconds to undo it (`restoreExpense`); see `withUndo`. */
export const deleteExpenseWithUndo = withUndo(deleteExpense, restoreExpense);

/** Deletes extra income with a few seconds to undo it (`restoreExtraIncome`); see `withUndo`. */
export const deleteIncomeWithUndo = withUndo(deleteExtraIncome, restoreExtraIncome);

/**
 * Deletes a fixed expense with a few seconds to undo it, which puts it back
 * in its place (`restoreFixedExpense`); see `withUndo`.
 */
export const deleteFixedExpenseWithUndo = withUndo(deleteFixedExpense, restoreFixedExpense);

/**
 * Deletes a planned income item, not extra income, with a few seconds to
 * undo it, which puts it back in its place (`restoreIncome`); see `withUndo`.
 */
export const deletePlannedIncomeWithUndo = withUndo(deleteIncome, restoreIncome);

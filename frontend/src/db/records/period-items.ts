// A period's planned income and fixed expenses (BR-INC-01 to BR-INC-05,
// BR-INC-07), one store for both.
import { and, asc, eq, isNull, sql } from 'drizzle-orm';

import type { Database } from '@/db/client';
import { fixedExpenses, incomes } from '@/db/schema';
import type { Minor } from '@/domain/money';
import { parseRepeat, type Repeat, type RepeatColumns, repeatColumns } from '@/domain/repeat';

import { write } from './write';

/**
 * A planned income item or fixed expense as the user edits it in its sheet
 * (BR-INC-01, BR-INC-02, BR-INC-04, BR-INC-07).
 */
export interface PeriodItemFields {
  name: string;
  /** One payment or charge, in minor units; 0 keeps it for a period it doesn't count in (BR-INC-04). */
  amount: Minor;
  /** Null when empty. */
  note: string | null;
  /** Null for once in each period. */
  repeat: Repeat | null;
  /** One emoji, or null for the default 💰 (`itemIcon`). */
  icon: string | null;
}

/** A planned income item or fixed expense as its sheet reads it. */
export interface StoredPeriodItem extends PeriodItemFields {
  id: string;
  periodId: string;
  /** Its place in the period's list, from 0 at the top (BR-INC-05). */
  position: number;
}

/** A table of a period's items, each in its place in the period's list (BR-INC-05). */
export type PeriodItemTable = typeof incomes | typeof fixedExpenses;

/** Matches a period's items in a table, deleted ones left out. */
export const itemsOf = (table: PeriodItemTable, periodId: string) =>
  and(eq(table.periodId, periodId), isNull(table.deletedAt));

/** Selects what an item's sheet and list show: its ID, its fields, and its repeat's columns. */
const itemFields = (table: PeriodItemTable) => ({
  id: table.id,
  name: table.name,
  amount: table.amount,
  note: table.note,
  icon: table.icon,
  repeatEvery: table.repeatEvery,
  repeatUnit: table.repeatUnit,
  repeatFrom: table.repeatFrom,
});

/** Selects an item's columns but the sync columns: its fields, its period, and its place. */
export const itemRow = (table: PeriodItemTable) => ({
  ...itemFields(table),
  periodId: table.periodId,
  position: table.position,
});

/**
 * Reads an item's repeat from its three columns (BR-INC-07).
 * @returns The item with `repeat` in their place, null for once in each period.
 */
const withRepeat = <T extends RepeatColumns>({
  repeatEvery,
  repeatUnit,
  repeatFrom,
  ...item
}: T) => ({
  ...item,
  repeat: parseRepeat(repeatEvery, repeatUnit, repeatFrom),
});

/**
 * Turns a period item's fields into the columns that store them.
 * @returns The name, amount, note, icon, and the repeat's three columns.
 */
const itemColumns = (item: PeriodItemFields) => ({
  name: item.name,
  amount: item.amount,
  note: item.note,
  icon: item.icon,
  ...repeatColumns(item.repeat),
});

/**
 * Reads and writes one kind of a period's items: planned income (`incomes`,
 * BR-INC-01) or fixed expenses (`fixedExpenses`, BR-INC-02). An item belongs
 * to one period: editing it changes only that period, and the next period
 * copies the items when it is created (BR-INC-03).
 * @returns The kind's reads and writes.
 */
const periodItemStore = (table: PeriodItemTable) => {
  /** Matches the item with an ID, unless it was deleted. */
  const live = (id: string) => and(eq(table.id, id), isNull(table.deletedAt));

  /**
   * Works out where an item added to a period's list goes: after the last one.
   * @returns e.g. 2 for a period with two items, 0 for one without any.
   */
  const nextPosition = (db: Database, periodId: string): number =>
    (db
      .select({ highest: sql<number | null>`max(${table.position})` })
      .from(table)
      .where(itemsOf(table, periodId))
      .get()?.highest ?? -1) + 1;

  /**
   * Reads an item to edit, with its note, icon, and repeat (BR-INC-07).
   * @returns It, or null if there is none with the ID, or it was deleted.
   */
  const read = (db: Database, id: string): StoredPeriodItem | null => {
    const row = db.select(itemRow(table)).from(table).where(live(id)).get();
    return row ? withRepeat(row) : null;
  };

  return {
    read,

    /**
     * Lists a period's items in the user's order (BR-INC-05).
     * @returns Each with its note, icon, and repeat (BR-INC-07).
     */
    list: (db: Database, periodId: string): (PeriodItemFields & { id: string })[] =>
      db
        .select(itemFields(table))
        .from(table)
        .where(itemsOf(table, periodId))
        .orderBy(asc(table.position))
        .all()
        .map(withRepeat),

    /**
     * Saves a new item last in its period's list, marked pending for sync.
     * Only that period has it.
     * @param id The new record's ID, from `newId()`.
     * @param now When the user saved it, in milliseconds since the epoch.
     * @throws If the write fails; nothing is saved then.
     */
    add: (
      db: Database,
      periodId: string,
      fields: PeriodItemFields,
      id: string,
      now: number,
    ): void =>
      write(db, now, (w) =>
        w.insertRecord(table, {
          id,
          periodId,
          position: nextPosition(w.db, periodId),
          ...itemColumns(fields),
        }),
      ),

    /**
     * Saves the user's changes to an item: its icon, name, amount, note, and
     * repeat (BR-INC-04, BR-INC-07).
     * @param now When the user saved it, in milliseconds since the epoch.
     * @throws If the write fails; nothing is saved then.
     */
    update: (db: Database, id: string, fields: PeriodItemFields, now: number): void =>
      write(db, now, (w) => w.updateRecord(table, itemColumns(fields), live(id))),

    /**
     * Saves the user's order of a period's items (BR-INC-05). Only the items
     * whose position changes are written, so only they sync.
     * @param ids Every item of the period, in the new order.
     * @param now When the user reordered them, in milliseconds since the epoch.
     * @throws If a write fails; nothing is saved then.
     */
    reorder: (db: Database, periodId: string, ids: readonly string[], now: number): void =>
      write(db, now, (w) => {
        const current = new Map(
          w.db
            .select({ id: table.id, position: table.position })
            .from(table)
            .where(itemsOf(table, periodId))
            .all()
            .map((row) => [row.id, row.position]),
        );
        ids.forEach((id, position) => {
          if (current.has(id) && current.get(id) !== position) {
            w.updateRecord(table, { position }, eq(table.id, id));
          }
        });
      }),

    /**
     * Deletes an item from its period, keeping a marker for sync (BR-OFF-05).
     * @param now When the user deleted it, in milliseconds since the epoch.
     * @returns It as it was, for `restore`, or null if there is none.
     * @throws If the write fails; nothing is deleted then.
     */
    remove: (db: Database, id: string, now: number): StoredPeriodItem | null =>
      write(db, now, (w) => {
        const stored = read(w.db, id);
        if (stored) {
          w.softDelete(table, eq(table.id, id));
        }
        return stored;
      }),

    /**
     * Undoes an item's deletion: saves it again in its old place, as a new
     * record, since a deleted row can't come back (BR-OFF-05).
     * @param deleted The item `remove` returned.
     * @param id The new record's ID, from `newId()`.
     * @param now When the user undid it, in milliseconds since the epoch.
     * @throws If the write fails; nothing is saved then.
     */
    restore: (db: Database, deleted: StoredPeriodItem, id: string, now: number): void =>
      write(db, now, (w) =>
        w.insertRecord(table, {
          id,
          periodId: deleted.periodId,
          position: deleted.position,
          ...itemColumns(deleted),
        }),
      ),
  };
};

/** A period's planned income items (BR-INC-01, BR-INC-03 to BR-INC-05, BR-INC-07). */
export const plannedIncome = periodItemStore(incomes);

export const {
  read: readIncome,
  add: addIncome,
  update: updateIncome,
  reorder: reorderIncomes,
  remove: deleteIncome,
  restore: restoreIncome,
} = plannedIncome;

/** A period's fixed expenses (BR-INC-02 to BR-INC-05, BR-INC-07). */
export const fixedExpenseItems = periodItemStore(fixedExpenses);

export const {
  read: readFixedExpense,
  add: addFixedExpense,
  update: updateFixedExpense,
  reorder: reorderFixedExpenses,
  remove: deleteFixedExpense,
  restore: restoreFixedExpense,
} = fixedExpenseItems;

// Reads and writes the account's records. Every write marks its rows pending,
// so the sync engine uploads them (BR-OFF-03, BR-OFF-04).
import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  isNotNull,
  isNull,
  lte,
  ne,
  type SQL,
  sql,
} from 'drizzle-orm';

import type { BigPurchaseSpread, PeriodRecords } from '@/domain/calculations';
import type { CategoryRename } from '@/domain/category';
import { addDays, type IsoDate } from '@/domain/date';
import { expenseDate } from '@/domain/expense';
import type { CurrencyCode, Minor } from '@/domain/money';
import type { Period, StartDay } from '@/domain/period';
import { parseRepeat, type PlannedAmount, type Repeat, repeatColumns } from '@/domain/repeat';
import { nextPeriods, type PeriodRows } from '@/domain/rollover';
import type { SetupRecords } from '@/domain/setup';
import { type GapChoice, startDayChange } from '@/domain/start-day';

import { notifyChange } from './changes';
import type { Database } from './client';
import { derivedId } from './ids';
import {
  categories,
  expenses,
  extraIncomes,
  fixedExpenses,
  incomes,
  periods,
  savingTargets,
  settings,
  syncedTables,
} from './schema';

/** The account settings as stored. */
export type Settings = typeof settings.$inferSelect;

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
const write = <R>(db: Database, now: number, run: (writer: Writer) => R): R => {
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

/**
 * Saves everything setup creates in one transaction, so a failure leaves no
 * half-finished account (BR-ACC-06).
 * @param now When setup finished, in milliseconds since the epoch.
 * @throws If a write fails; nothing is saved then.
 */
export const saveSetup = (db: Database, records: SetupRecords, now: number): void =>
  write(db, now, (w) => {
    w.insertRecord(settings, records.settings);
    w.insertRecord(categories, records.categories);
    w.insertRecord(periods, records.period);
    w.insertRecord(incomes, records.incomes);
    w.insertRecord(fixedExpenses, records.fixedExpenses);
    if (records.savingTarget) {
      w.insertRecord(savingTargets, records.savingTarget);
    }
  });

/**
 * Reads the account settings.
 * @returns The settings, or null before setup has finished (BR-ACC-06).
 */
export const readSettings = (db: Database): Settings | null =>
  db.select().from(settings).where(isNull(settings.deletedAt)).get() ?? null;

/** The account settings screens show amounts and charts with. */
export interface Account {
  /** The account currency (BR-SET-03); `USD` before setup has finished. */
  currency: CurrencyCode;
  /** How big purchases are spread on the charts (BR-SET-05); `daysLeft` before setup has finished. */
  bigPurchaseSpread: BigPurchaseSpread;
}

/**
 * Reads the account currency and how big purchases are spread.
 * @returns Them, or their defaults before setup has finished.
 */
export const readAccount = (db: Database): Account => {
  const row = db
    .select({ currency: settings.currency, bigPurchaseSpread: settings.bigPurchaseSpread })
    .from(settings)
    .where(isNull(settings.deletedAt))
    .get();
  return {
    currency: row?.currency ?? 'USD',
    bigPurchaseSpread: row?.bigPurchaseSpread ?? 'daysLeft',
  };
};

/**
 * Reads the records of the period containing a date, which the calculations
 * need (BR-CALC). Deleted rows are left out, and a period without a saving
 * target counts it as 0.
 * @returns The period's records, with no expenses yet, or null if no period contains the date.
 */
export const readPeriodRecords = (db: Database, date: string): PeriodRecords | null => {
  const period = db
    .select()
    .from(periods)
    .where(and(lte(periods.startDate, date), gte(periods.endDate, date), isNull(periods.deletedAt)))
    .get();
  if (!period) {
    return null;
  }
  /** Reads the period's items in a table, with their repeats (BR-CALC-11). */
  const planned = (table: PeriodItemTable): PlannedAmount[] =>
    db
      .select({
        amount: table.amount,
        repeatEvery: table.repeatEvery,
        repeatUnit: table.repeatUnit,
        repeatFrom: table.repeatFrom,
      })
      .from(table)
      .where(and(eq(table.periodId, period.id), isNull(table.deletedAt)))
      .all()
      .map((row) => ({
        amount: row.amount,
        repeat: parseRepeat(row.repeatEvery, row.repeatUnit, row.repeatFrom),
      }));
  const target = db
    .select({ amount: savingTargets.amount })
    .from(savingTargets)
    .where(and(eq(savingTargets.periodId, period.id), isNull(savingTargets.deletedAt)))
    .get();

  return {
    period: { start: period.startDate, end: period.endDate },
    income: planned(incomes),
    fixedExpenses: planned(fixedExpenses),
    savingTarget: target?.amount ?? 0,
    expenses: db
      .select({
        amount: expenses.amount,
        date: expenses.date,
        isBigPurchase: expenses.isBigPurchase,
      })
      .from(expenses)
      .where(
        and(
          gte(expenses.date, period.startDate),
          lte(expenses.date, period.endDate),
          isNull(expenses.deletedAt),
        ),
      )
      .all(),
    extraIncome: db
      .select({ amount: extraIncomes.amount, date: extraIncomes.date })
      .from(extraIncomes)
      .where(
        and(
          gte(extraIncomes.date, period.startDate),
          lte(extraIncomes.date, period.endDate),
          isNull(extraIncomes.deletedAt),
        ),
      )
      .all(),
  };
};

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

/** Whether a record's latest change reached the API (BR-OFF-04). */
export type SyncState = 'synced' | 'pending' | 'failed';

/**
 * Reads the expenses of the period containing a date, newest first by when
 * each happened, for the home screen's list (BR-DSH-06). Expenses whose
 * category was archived still show it (BR-CAT-03). Deleted expenses are left
 * out.
 * @returns The expenses, the latest first; empty if no period contains the date.
 */
export const readPeriodExpenses = (db: Database, date: IsoDate): ListedExpense[] => {
  const period = db
    .select({ startDate: periods.startDate, endDate: periods.endDate })
    .from(periods)
    .where(and(lte(periods.startDate, date), gte(periods.endDate, date), isNull(periods.deletedAt)))
    .get();
  if (!period) {
    return [];
  }
  return (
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
      .innerJoin(categories, eq(categories.id, expenses.categoryId))
      .where(
        and(
          gte(expenses.date, period.startDate),
          lte(expenses.date, period.endDate),
          isNull(expenses.deletedAt),
        ),
      )
      // IDs are UUIDv7s, so two expenses at the same moment list the later-recorded first.
      .orderBy(desc(expenses.spentAt), desc(expenses.id))
      .all()
      .map(({ pending, syncError, ...expense }) => ({
        ...expense,
        sync: syncError !== null ? 'failed' : pending ? 'pending' : 'synced',
      }))
  );
};

/** A category as offered when recording an expense. */
export type Category = Pick<typeof categories.$inferSelect, 'id' | 'name' | 'emoji'>;

/**
 * Reads the categories offered for a new expense: the active ones, in the
 * user's order (BR-CAT-02, BR-CAT-03).
 * @returns The categories, first position first.
 */
export const readCategories = (db: Database): Category[] =>
  db
    .select({ id: categories.id, name: categories.name, emoji: categories.emoji })
    .from(categories)
    .where(and(isNull(categories.archivedAt), isNull(categories.deletedAt)))
    .orderBy(asc(categories.position))
    .all();

/**
 * Reads the start date of the account's first period, before which no
 * expense can be dated (BR-EXP-02).
 * @returns e.g. `'2026-11-01'`, or null before setup has finished.
 */
export const readFirstPeriodStart = (db: Database): IsoDate | null =>
  db
    .select({ startDate: periods.startDate })
    .from(periods)
    .where(isNull(periods.deletedAt))
    .orderBy(asc(periods.startDate))
    .get()?.startDate ?? null;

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

/**
 * Reads the latest period with its items, which the next period copies
 * (BR-PER-03).
 * @returns The period's rows, or null before setup has finished.
 */
const readLatestPeriod = (db: Database): PeriodRows | null => {
  const period = db
    .select({ id: periods.id, startDate: periods.startDate, endDate: periods.endDate })
    .from(periods)
    .where(isNull(periods.deletedAt))
    .orderBy(desc(periods.startDate))
    .get();
  if (!period) {
    return null;
  }
  const items = <T extends typeof incomes | typeof fixedExpenses>(table: T) =>
    and(eq(table.periodId, period.id), isNull(table.deletedAt));
  return {
    period,
    incomes: db
      .select({
        id: incomes.id,
        periodId: incomes.periodId,
        name: incomes.name,
        amount: incomes.amount,
        note: incomes.note,
        position: incomes.position,
        repeatEvery: incomes.repeatEvery,
        repeatUnit: incomes.repeatUnit,
        repeatFrom: incomes.repeatFrom,
        icon: incomes.icon,
      })
      .from(incomes)
      .where(items(incomes))
      .all(),
    fixedExpenses: db
      .select({
        id: fixedExpenses.id,
        periodId: fixedExpenses.periodId,
        name: fixedExpenses.name,
        amount: fixedExpenses.amount,
        note: fixedExpenses.note,
        position: fixedExpenses.position,
        repeatEvery: fixedExpenses.repeatEvery,
        repeatUnit: fixedExpenses.repeatUnit,
        repeatFrom: fixedExpenses.repeatFrom,
        icon: fixedExpenses.icon,
      })
      .from(fixedExpenses)
      .where(items(fixedExpenses))
      .all(),
    savingTarget:
      db
        .select({
          id: savingTargets.id,
          periodId: savingTargets.periodId,
          amount: savingTargets.amount,
        })
        .from(savingTargets)
        .where(and(eq(savingTargets.periodId, period.id), isNull(savingTargets.deletedAt)))
        .get() ?? null,
  };
};

/**
 * Creates the periods missing up to the one containing today, each copying
 * the income, fixed expenses, and saving target of the one before
 * (BR-PER-03), in one transaction. Their IDs derive from what they copy, so
 * a record another device already created is left as it is.
 * @param now When it runs, in milliseconds since the epoch.
 * @returns How many periods it created: 0 while the latest one hasn't ended,
 *   or before setup has finished.
 * @throws If a write fails; nothing is saved then.
 */
export const ensureCurrentPeriod = (db: Database, today: IsoDate, now: number): number =>
  write(db, now, (w) => {
    const account = readSettings(w.db);
    const latest = readLatestPeriod(w.db);
    if (!account || !latest) {
      return 0;
    }
    const newPeriods = nextPeriods(latest, {
      userId: account.id,
      startDay: account.periodStartDay,
      today,
      derivedId,
      nextPeriodEnd: account.nextPeriodEnd,
    });
    const keepExisting = { keepExisting: true };
    for (const rows of newPeriods) {
      w.insertRecord(periods, rows.period, keepExisting);
      w.insertRecord(incomes, rows.incomes, keepExisting);
      w.insertRecord(fixedExpenses, rows.fixedExpenses, keepExisting);
      if (rows.savingTarget) {
        w.insertRecord(savingTargets, rows.savingTarget, keepExisting);
      }
    }
    return newPeriods.length;
  });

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

/**
 * Chooses how big purchases are spread on the charts (BR-SET-05). Daily
 * allowances and period results don't change.
 * @param now When the user changed it, in milliseconds since the epoch.
 */
export const setBigPurchaseSpread = (db: Database, spread: BigPurchaseSpread, now: number): void =>
  write(db, now, (w) => w.updateRecord(settings, { bigPurchaseSpread: spread }));

/**
 * Reads the period containing a date.
 * @returns Its ID and dates, or null if no period contains the date.
 */
export const readPeriodOn = (db: Database, date: IsoDate): (Period & { id: string }) | null => {
  const period = db
    .select({ id: periods.id, start: periods.startDate, end: periods.endDate })
    .from(periods)
    .where(and(lte(periods.startDate, date), gte(periods.endDate, date), isNull(periods.deletedAt)))
    .get();
  return period ?? null;
};

/**
 * Changes the period start day (BR-PER-05). Past periods and the current
 * period's start keep their dates. The days between the current period's
 * end and the next new start go where `choice` says: the current period then
 * ends later, or the next period, created when this one ends, does.
 * @param today Today's date, which decides the current period.
 * @param now When the user changed it, in milliseconds since the epoch.
 * @throws If no period contains today, or a write fails; nothing is saved then.
 */
export const changeStartDay = (
  db: Database,
  startDay: StartDay,
  choice: GapChoice,
  today: IsoDate,
  now: number,
): void =>
  write(db, now, (w) => {
    const current = readPeriodOn(w.db, today);
    if (!current) {
      throw new Error('No period contains today');
    }
    const change = startDayChange(current, startDay, choice);
    w.updateRecord(settings, { periodStartDay: startDay, nextPeriodEnd: change.nextPeriodEnd });
    if (change.currentEnd !== current.end) {
      w.updateRecord(periods, { endDate: change.currentEnd }, eq(periods.id, current.id));
    }
  });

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

/** The items of a period the user edits (BR-INC-01, BR-INC-02, BR-TGT-01). */
export interface PeriodItems {
  period: Period & { id: string };
  /** Each with its note, icon, and repeat (BR-INC-07), null for one paid once in each period. */
  incomes: (PeriodItemFields & { id: string })[];
  /** Each with its icon and repeat (BR-INC-07), null for one charged once in each period. */
  fixedExpenses: (PeriodItemFields & { id: string })[];
  /** 0 when the period has no saving target. */
  savingTarget: Minor;
}

/**
 * Reads a period's dates.
 * @returns Its ID and dates, or null if there is no such period.
 */
export const readPeriod = (db: Database, periodId: string): (Period & { id: string }) | null =>
  db
    .select({ id: periods.id, start: periods.startDate, end: periods.endDate })
    .from(periods)
    .where(and(eq(periods.id, periodId), isNull(periods.deletedAt)))
    .get() ?? null;

/**
 * Reads a period with its income, fixed expenses, and saving target, each
 * list in the user's order. Deleted items are left out.
 * @returns The items, or null if there is no such period.
 */
export const readPeriodItems = (db: Database, periodId: string): PeriodItems | null => {
  const period = readPeriod(db, periodId);
  if (!period) {
    return null;
  }
  const of = <T extends typeof incomes | typeof fixedExpenses>(table: T) =>
    and(eq(table.periodId, periodId), isNull(table.deletedAt));
  return {
    period,
    incomes: db
      .select({
        id: incomes.id,
        name: incomes.name,
        amount: incomes.amount,
        note: incomes.note,
        icon: incomes.icon,
        repeatEvery: incomes.repeatEvery,
        repeatUnit: incomes.repeatUnit,
        repeatFrom: incomes.repeatFrom,
      })
      .from(incomes)
      .where(of(incomes))
      .orderBy(asc(incomes.position))
      .all()
      .map(({ repeatEvery, repeatUnit, repeatFrom, ...item }) => ({
        ...item,
        repeat: parseRepeat(repeatEvery, repeatUnit, repeatFrom),
      })),
    fixedExpenses: db
      .select({
        id: fixedExpenses.id,
        name: fixedExpenses.name,
        amount: fixedExpenses.amount,
        note: fixedExpenses.note,
        icon: fixedExpenses.icon,
        repeatEvery: fixedExpenses.repeatEvery,
        repeatUnit: fixedExpenses.repeatUnit,
        repeatFrom: fixedExpenses.repeatFrom,
      })
      .from(fixedExpenses)
      .where(of(fixedExpenses))
      .orderBy(asc(fixedExpenses.position))
      .all()
      .map(({ repeatEvery, repeatUnit, repeatFrom, ...item }) => ({
        ...item,
        repeat: parseRepeat(repeatEvery, repeatUnit, repeatFrom),
      })),
    savingTarget:
      db
        .select({ amount: savingTargets.amount })
        .from(savingTargets)
        .where(and(eq(savingTargets.periodId, periodId), isNull(savingTargets.deletedAt)))
        .get()?.amount ?? 0,
  };
};

/** A table of a period's items, each in its place in the period's list (BR-INC-05). */
type PeriodItemTable = typeof incomes | typeof fixedExpenses;

/**
 * Works out where an item added to a period's list goes: after the last one.
 * @returns e.g. 2 for a period with two items, 0 for one without any.
 */
const nextPosition = (db: Database, table: PeriodItemTable, periodId: string): number =>
  (db
    .select({ highest: sql<number | null>`max(${table.position})` })
    .from(table)
    .where(and(eq(table.periodId, periodId), isNull(table.deletedAt)))
    .get()?.highest ?? -1) + 1;

/**
 * Saves the user's order of a period's items (BR-INC-05). Only the items
 * whose position changes are written, so only they sync.
 * @param ids Every item of the period, in the new order.
 * @param now When the user reordered them, in milliseconds since the epoch.
 * @throws If a write fails; nothing is saved then.
 */
const reorderPeriodItems = (
  db: Database,
  table: PeriodItemTable,
  periodId: string,
  ids: readonly string[],
  now: number,
): void =>
  write(db, now, (w) => {
    const current = new Map(
      w.db
        .select({ id: table.id, position: table.position })
        .from(table)
        .where(and(eq(table.periodId, periodId), isNull(table.deletedAt)))
        .all()
        .map((row) => [row.id, row.position]),
    );
    ids.forEach((id, position) => {
      if (current.has(id) && current.get(id) !== position) {
        w.updateRecord(table, { position }, eq(table.id, id));
      }
    });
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
 * Reads a planned income item to edit, with its note, icon, and repeat
 * (BR-INC-01, BR-INC-07).
 * @returns It, or null if there is none with the ID, or it was deleted.
 */
export const readIncome = (db: Database, id: string): StoredPeriodItem | null => {
  const row = db
    .select()
    .from(incomes)
    .where(and(eq(incomes.id, id), isNull(incomes.deletedAt)))
    .get();
  return row
    ? {
        id: row.id,
        periodId: row.periodId,
        position: row.position,
        name: row.name,
        amount: row.amount,
        note: row.note,
        repeat: parseRepeat(row.repeatEvery, row.repeatUnit, row.repeatFrom),
        icon: row.icon,
      }
    : null;
};

/**
 * Saves a new planned income item last in its period's list, marked pending
 * for sync (BR-INC-01). Only that period has it: other periods keep their
 * own items, and the next period copies it when it is created (BR-INC-03).
 * @param id The new record's ID, from `newId()`.
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const addIncome = (
  db: Database,
  periodId: string,
  item: PeriodItemFields,
  id: string,
  now: number,
): void =>
  write(db, now, (w) =>
    w.insertRecord(incomes, {
      id,
      periodId,
      position: nextPosition(w.db, incomes, periodId),
      ...itemColumns(item),
    }),
  );

/**
 * Saves the user's changes to a planned income item: its icon, name, amount,
 * note, and repeat (BR-INC-01, BR-INC-04, BR-INC-07). Only its own period changes
 * (BR-INC-03).
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const updateIncome = (db: Database, id: string, item: PeriodItemFields, now: number): void =>
  write(db, now, (w) =>
    w.updateRecord(incomes, itemColumns(item), and(eq(incomes.id, id), isNull(incomes.deletedAt))),
  );

/**
 * Saves the user's order of a period's planned income (BR-INC-05). Only
 * the items whose position changes are written, so only they sync.
 * @param ids Every income item of the period, in the new order.
 * @param now When the user reordered them, in milliseconds since the epoch.
 * @throws If a write fails; nothing is saved then.
 */
export const reorderIncomes = (
  db: Database,
  periodId: string,
  ids: readonly string[],
  now: number,
): void => reorderPeriodItems(db, incomes, periodId, ids, now);

/**
 * Deletes a planned income item from its period, keeping a marker for sync
 * (BR-INC-01, BR-OFF-05).
 * @param now When the user deleted it, in milliseconds since the epoch.
 * @returns It as it was, for `restoreIncome`, or null if there is none.
 * @throws If the write fails; nothing is deleted then.
 */
export const deleteIncome = (db: Database, id: string, now: number): StoredPeriodItem | null =>
  write(db, now, (w) => {
    const stored = readIncome(w.db, id);
    if (stored) {
      w.softDelete(incomes, eq(incomes.id, id));
    }
    return stored;
  });

/**
 * Undoes a planned income item's deletion: saves it again in its old place,
 * as a new record, since a deleted row can't come back (BR-OFF-05).
 * @param deleted The item `deleteIncome` returned.
 * @param id The new record's ID, from `newId()`.
 * @param now When the user undid it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const restoreIncome = (
  db: Database,
  deleted: StoredPeriodItem,
  id: string,
  now: number,
): void =>
  write(db, now, (w) =>
    w.insertRecord(incomes, {
      id,
      periodId: deleted.periodId,
      position: deleted.position,
      ...itemColumns(deleted),
    }),
  );

/**
 * Reads a fixed expense to edit, with its icon and repeat (BR-INC-02, BR-INC-07).
 * @returns It, or null if there is none with the ID, or it was deleted.
 */
export const readFixedExpense = (db: Database, id: string): StoredPeriodItem | null => {
  const row = db
    .select()
    .from(fixedExpenses)
    .where(and(eq(fixedExpenses.id, id), isNull(fixedExpenses.deletedAt)))
    .get();
  return row
    ? {
        id: row.id,
        periodId: row.periodId,
        position: row.position,
        name: row.name,
        amount: row.amount,
        note: row.note,
        repeat: parseRepeat(row.repeatEvery, row.repeatUnit, row.repeatFrom),
        icon: row.icon,
      }
    : null;
};

/**
 * Saves a new fixed expense last in its period's list, marked pending for
 * sync (BR-INC-02). Only that period has it: other periods keep their own
 * items, and the next period copies it when it is created (BR-INC-03).
 * @param id The new record's ID, from `newId()`.
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const addFixedExpense = (
  db: Database,
  periodId: string,
  item: PeriodItemFields,
  id: string,
  now: number,
): void =>
  write(db, now, (w) =>
    w.insertRecord(fixedExpenses, {
      id,
      periodId,
      position: nextPosition(w.db, fixedExpenses, periodId),
      ...itemColumns(item),
    }),
  );

/**
 * Saves the user's changes to a fixed expense: its icon, name, amount, note,
 * and repeat (BR-INC-02, BR-INC-04, BR-INC-07). Only its own period changes.
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const updateFixedExpense = (
  db: Database,
  id: string,
  item: PeriodItemFields,
  now: number,
): void =>
  write(db, now, (w) =>
    w.updateRecord(
      fixedExpenses,
      itemColumns(item),
      and(eq(fixedExpenses.id, id), isNull(fixedExpenses.deletedAt)),
    ),
  );

/**
 * Saves the user's order of a period's fixed expenses (BR-INC-05). Only
 * the items whose position changes are written, so only they sync.
 * @param ids Every fixed expense of the period, in the new order.
 * @param now When the user reordered them, in milliseconds since the epoch.
 * @throws If a write fails; nothing is saved then.
 */
export const reorderFixedExpenses = (
  db: Database,
  periodId: string,
  ids: readonly string[],
  now: number,
): void => reorderPeriodItems(db, fixedExpenses, periodId, ids, now);

/**
 * Deletes a fixed expense from its period, keeping a marker for sync
 * (BR-INC-02, BR-OFF-05).
 * @param now When the user deleted it, in milliseconds since the epoch.
 * @returns It as it was, for `restoreFixedExpense`, or null if there is none.
 * @throws If the write fails; nothing is deleted then.
 */
export const deleteFixedExpense = (
  db: Database,
  id: string,
  now: number,
): StoredPeriodItem | null =>
  write(db, now, (w) => {
    const stored = readFixedExpense(w.db, id);
    if (stored) {
      w.softDelete(fixedExpenses, eq(fixedExpenses.id, id));
    }
    return stored;
  });

/**
 * Undoes a fixed expense's deletion: saves it again in its old place, as a
 * new record, since a deleted row can't come back (BR-OFF-05).
 * @param deleted The fixed expense `deleteFixedExpense` returned.
 * @param id The new record's ID, from `newId()`.
 * @param now When the user undid it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const restoreFixedExpense = (
  db: Database,
  deleted: StoredPeriodItem,
  id: string,
  now: number,
): void =>
  write(db, now, (w) =>
    w.insertRecord(fixedExpenses, {
      id,
      periodId: deleted.periodId,
      position: deleted.position,
      ...itemColumns(deleted),
    }),
  );

/**
 * Sets a period's saving target (BR-TGT-01, BR-TGT-02); 0 clears it. The
 * target's ID derives from its period's, so it is never deleted, only set to
 * 0: a deleted row never comes back (see docs/architecture/offline-sync.md).
 * @param now When the user saved it, in milliseconds since the epoch.
 */
export const saveSavingTarget = (
  db: Database,
  periodId: string,
  amount: Minor,
  now: number,
): void =>
  write(db, now, (w) => {
    const id = derivedId(periodId, 'saving-target');
    const stored = w.db.select().from(savingTargets).where(eq(savingTargets.id, id)).get();
    if (!stored) {
      w.insertRecord(savingTargets, { id, periodId, amount });
    } else if (stored.amount !== amount) {
      w.updateRecord(savingTargets, { amount }, eq(savingTargets.id, id));
    }
  });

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
 * Reads a category, archived or not, e.g. to show the one an expense in an
 * archived category keeps (BR-CAT-03).
 * @returns The category, or null if there is none with the ID.
 */
export const readCategory = (db: Database, id: string): Category | null =>
  db
    .select({ id: categories.id, name: categories.name, emoji: categories.emoji })
    .from(categories)
    .where(eq(categories.id, id))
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

/**
 * Finds the periods just before and after one, for stepping through them
 * (BR-HIS-01). A period after the current one only exists once it starts.
 * @returns Each neighbour's ID and dates, or null where there is none.
 */
export const readNeighbourPeriods = (
  db: Database,
  period: Period,
): { previous: (Period & { id: string }) | null; next: (Period & { id: string }) | null } => {
  const columns = { id: periods.id, start: periods.startDate, end: periods.endDate };
  return {
    previous:
      db
        .select(columns)
        .from(periods)
        .where(and(lte(periods.endDate, addDays(period.start, -1)), isNull(periods.deletedAt)))
        .orderBy(desc(periods.startDate))
        .get() ?? null,
    next:
      db
        .select(columns)
        .from(periods)
        .where(and(gte(periods.startDate, addDays(period.end, 1)), isNull(periods.deletedAt)))
        .orderBy(asc(periods.startDate))
        .get() ?? null,
  };
};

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
 * Reads the extra income of the period containing a date, newest first by
 * when each arrived (BR-DSH-06). Deleted ones are left out.
 * @returns The income, the latest first; empty if no period contains the date.
 */
export const readPeriodExtraIncome = (db: Database, date: IsoDate): ListedIncome[] => {
  const period = readPeriodOn(db, date);
  if (!period) {
    return [];
  }
  return (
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
      .where(
        and(
          gte(extraIncomes.date, period.start),
          lte(extraIncomes.date, period.end),
          isNull(extraIncomes.deletedAt),
        ),
      )
      // IDs are UUIDv7s, so two incomes at the same moment list the later-recorded first.
      .orderBy(desc(extraIncomes.receivedAt), desc(extraIncomes.id))
      .all()
      .map(({ pending, syncError, ...income }) => ({
        ...income,
        sync: syncError !== null ? 'failed' : pending ? 'pending' : 'synced',
      }))
  );
};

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

/** A category as the Categories screen and its edit sheet show it (BR-CAT-02, BR-CAT-03). */
export type ManagedCategory = Pick<
  typeof categories.$inferSelect,
  'id' | 'name' | 'emoji' | 'position' | 'archivedAt'
>;

/** The categories the user manages: those not deleted, split by whether they are archived. */
export interface ManagedCategories {
  /** The active ones, in the user's order (BR-CAT-02). */
  active: ManagedCategory[];
  /** The archived ones, by name (BR-CAT-03). */
  archived: ManagedCategory[];
}

/**
 * Reads every category that isn't deleted, for the Categories screen and the
 * name check (BR-CAT-02 to BR-CAT-04).
 * @returns The active ones in the user's order, and the archived ones by name.
 */
export const readManagedCategories = (db: Database): ManagedCategories => {
  const rows = db
    .select({
      id: categories.id,
      name: categories.name,
      emoji: categories.emoji,
      position: categories.position,
      archivedAt: categories.archivedAt,
    })
    .from(categories)
    .where(isNull(categories.deletedAt))
    .orderBy(asc(categories.position), asc(categories.name))
    .all();
  return {
    active: rows.filter((row) => row.archivedAt === null),
    archived: rows
      .filter((row) => row.archivedAt !== null)
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
};

/**
 * Reads a category to edit, archived or not.
 * @returns It, or null if there is none with the ID, or it was deleted.
 */
export const readManagedCategory = (db: Database, id: string): ManagedCategory | null =>
  db
    .select({
      id: categories.id,
      name: categories.name,
      emoji: categories.emoji,
      position: categories.position,
      archivedAt: categories.archivedAt,
    })
    .from(categories)
    .where(and(eq(categories.id, id), isNull(categories.deletedAt)))
    .get() ?? null;

/** A category's name and emoji as the user typed them. */
export interface CategoryFields {
  name: string;
  emoji: string;
}

/**
 * Works out the position after every category's, so a new or unarchived one
 * comes last when recording an expense (BR-CAT-02).
 * @returns e.g. 8 when the highest position is 7; 0 without categories.
 */
const nextCategoryPosition = (db: Database): number =>
  (db
    .select({ highest: sql<number | null>`max(${categories.position})` })
    .from(categories)
    .where(isNull(categories.deletedAt))
    .get()?.highest ?? -1) + 1;

/**
 * Saves a new category, last in the user's order, and marks it pending for
 * sync (BR-CAT-02). The caller checks that its name is free (BR-CAT-04).
 * @param id The new record's ID, from `newId()`.
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const addCategory = (db: Database, fields: CategoryFields, id: string, now: number): void =>
  write(db, now, (w) =>
    w.insertRecord(categories, {
      id,
      name: fields.name.trim(),
      emoji: fields.emoji,
      position: nextCategoryPosition(w.db),
      archivedAt: null,
    }),
  );

/**
 * Renames a category or changes its emoji (BR-CAT-02). Its expenses show
 * the new name and emoji straight away. The caller checks that the name is
 * free (BR-CAT-04).
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const updateCategory = (
  db: Database,
  id: string,
  fields: CategoryFields,
  now: number,
): void =>
  write(db, now, (w) =>
    w.updateRecord(
      categories,
      { name: fields.name.trim(), emoji: fields.emoji },
      and(eq(categories.id, id), isNull(categories.deletedAt)),
    ),
  );

/**
 * Archives a category, so it isn't offered for new expenses while past
 * expenses keep it, or unarchives it, last in the user's order (BR-CAT-03).
 * @param now When the user did it, in milliseconds since the epoch; also
 *   the archive's date.
 * @throws If the write fails; nothing is saved then.
 */
export const setCategoryArchived = (
  db: Database,
  id: string,
  archived: boolean,
  now: number,
): void =>
  write(db, now, (w) =>
    w.updateRecord(
      categories,
      archived ? { archivedAt: now } : { archivedAt: null, position: nextCategoryPosition(w.db) },
      and(eq(categories.id, id), isNull(categories.deletedAt)),
    ),
  );

/**
 * Saves the user's order of the active categories: the order shown when
 * recording an expense (BR-CAT-02). Only categories whose position changes
 * are written, so only they sync.
 * @param ids Every active category's ID, in the new order.
 * @param now When the user reordered them, in milliseconds since the epoch.
 * @throws If a write fails; nothing is saved then.
 */
export const reorderCategories = (db: Database, ids: readonly string[], now: number): void =>
  write(db, now, (w) => {
    const current = new Map(
      readManagedCategories(w.db).active.map((category) => [category.id, category.position]),
    );
    ids.forEach((id, position) => {
      if (current.has(id) && current.get(id) !== position) {
        w.updateRecord(categories, { position }, eq(categories.id, id));
      }
    });
  });

/**
 * Renames categories in one transaction, e.g. the default ones after the app
 * language changes (BR-CAT-06). Only categories whose name changes are
 * written, so only they sync; deleted ones are left alone. The caller checks
 * that the names are free (BR-CAT-04).
 * @param now When the language changed, in milliseconds since the epoch.
 * @throws If a write fails; nothing is renamed then.
 */
export const renameCategories = (
  db: Database,
  renames: readonly CategoryRename[],
  now: number,
): void =>
  write(db, now, (w) => {
    for (const { id, name } of renames) {
      w.updateRecord(
        categories,
        { name },
        and(eq(categories.id, id), ne(categories.name, name), isNull(categories.deletedAt)),
      );
    }
  });

/**
 * Counts the expenses that have a category, deleted ones left out, in every
 * period: a category can be deleted only without any (BR-CAT-05).
 * @returns e.g. 0 for a category no expense uses.
 */
export const countCategoryExpenses = (db: Database, id: string): number =>
  db
    .select({ n: count() })
    .from(expenses)
    .where(and(eq(expenses.categoryId, id), isNull(expenses.deletedAt)))
    .get()?.n ?? 0;

/**
 * Deletes a category no expense uses (BR-CAT-05). The caller checks with
 * `countCategoryExpenses`; if another device recorded an expense in it before
 * the deletion synced, the API archives it instead, and the device pulls it
 * back archived.
 * @param now When the user deleted it, in milliseconds since the epoch.
 * @returns The deleted category, to undo with `restoreCategory`; null if it
 *   was already gone.
 * @throws If the write fails; nothing is deleted then.
 */
export const deleteCategory = (db: Database, id: string, now: number): ManagedCategory | null =>
  write(db, now, (w) => {
    const stored = readManagedCategory(w.db, id);
    if (stored) {
      w.softDelete(categories, eq(categories.id, id));
    }
    return stored;
  });

/**
 * Undoes a category's deletion (BR-CAT-05): saves it again in its old place,
 * as a new record, since a deleted row can't come back (BR-OFF-05).
 * @param deleted The category `deleteCategory` returned.
 * @param id The new record's ID, from `newId()`.
 * @param now When the user undid it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const restoreCategory = (
  db: Database,
  deleted: ManagedCategory,
  id: string,
  now: number,
): void =>
  write(db, now, (w) =>
    w.insertRecord(categories, {
      id,
      name: deleted.name,
      emoji: deleted.emoji,
      position: deleted.position,
      archivedAt: deleted.archivedAt,
    }),
  );

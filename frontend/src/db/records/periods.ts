// Saving periods: finding them, creating the next ones (BR-PER-03), changing
// the start day (BR-PER-05), and each one's saving target (BR-TGT-01).
import { and, asc, desc, eq, gte, isNull, lte } from 'drizzle-orm';

import type { Database } from '@/db/client';
import { derivedId } from '@/db/ids';
import {
  expenses,
  extraIncomes,
  fixedExpenses,
  incomes,
  periods,
  savingTargets,
  settings,
} from '@/db/schema';
import { addDays, type IsoDate } from '@/domain/date';
import type { Minor } from '@/domain/money';
import type { Period, StartDay } from '@/domain/period';
import { nextPeriods, type PeriodRows } from '@/domain/rollover';
import { type GapChoice, startDayChange } from '@/domain/start-day';

import { readSettings } from './account';
import { itemRow, itemsOf, type PeriodItemTable } from './period-items';
import { write } from './write';

/** A table of records that a date puts in a period, as expenses are (BR-EXP-07, BR-INC-06). */
type DatedTable = typeof expenses | typeof extraIncomes;

/**
 * Matches the records of a table dated in a range, both ends included,
 * deleted ones left out.
 */
export const datedIn = (table: DatedTable, range: Period) =>
  and(gte(table.date, range.start), lte(table.date, range.end), isNull(table.deletedAt));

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
  /** Reads the period's items in a table, as stored. */
  const items = (table: PeriodItemTable) =>
    db.select(itemRow(table)).from(table).where(itemsOf(table, period.id)).all();
  return {
    period,
    incomes: items(incomes),
    fixedExpenses: items(fixedExpenses),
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

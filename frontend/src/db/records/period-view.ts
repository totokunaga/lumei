// What screens show of a period: its items, its expenses and extra income,
// and the records the calculations need (BR-CALC, BR-DSH).
import { and, eq, isNull } from 'drizzle-orm';

import type { Database } from '@/db/client';
import { savingTargets } from '@/db/schema';
import type { PeriodRecords } from '@/domain/calculations';
import type { IsoDate } from '@/domain/date';
import type { Minor } from '@/domain/money';
import type { Period } from '@/domain/period';

import { type ListedExpense, listedExpenses, readExpenseRows } from './expenses';
import { type ListedIncome, readExtraIncomeIn } from './extra-income';
import { fixedExpenseItems, type PeriodItemFields, plannedIncome } from './period-items';
import { readPeriod, readPeriodOn } from './periods';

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
 * Reads a period's income, fixed expenses, and saving target, each list in
 * the user's order. Deleted items are left out.
 * @returns The items, with the period.
 */
const readItemsOf = (db: Database, period: Period & { id: string }): PeriodItems => ({
  period,
  incomes: plannedIncome.list(db, period.id),
  fixedExpenses: fixedExpenseItems.list(db, period.id),
  savingTarget:
    db
      .select({ amount: savingTargets.amount })
      .from(savingTargets)
      .where(and(eq(savingTargets.periodId, period.id), isNull(savingTargets.deletedAt)))
      .get()?.amount ?? 0,
});

/**
 * Reads a period with its income, fixed expenses, and saving target, each
 * list in the user's order. Deleted items are left out.
 * @returns The items, or null if there is no such period.
 */
export const readPeriodItems = (db: Database, periodId: string): PeriodItems | null => {
  const period = readPeriod(db, periodId);
  return period && readItemsOf(db, period);
};

/**
 * A period as the home screen shows it: its items, its expenses and extra
 * income, and the records the calculations need, each table read once.
 */
export interface PeriodView extends PeriodItems {
  /** What the calculations need (BR-CALC), every expense included. */
  records: PeriodRecords;
  /** Its expenses with their category, the latest first (BR-DSH-06). */
  expenses: ListedExpense[];
  /** Its extra income, the latest first (BR-INC-06, BR-DSH-06). */
  extraIncome: ListedIncome[];
}

/**
 * Reads the period containing a date with everything the home screen shows
 * of it. Deleted rows are left out, and a period without a saving target
 * counts it as 0.
 * @returns The period's view, or null if no period contains the date.
 */
export const readPeriodView = (db: Database, date: IsoDate): PeriodView | null => {
  const period = readPeriodOn(db, date);
  if (!period) {
    return null;
  }
  const items = readItemsOf(db, period);
  const expenseRows = readExpenseRows(db, period);
  const extraIncome = readExtraIncomeIn(db, period);
  return {
    ...items,
    records: {
      period: { start: period.start, end: period.end },
      // Each counted as often as it is paid or charged in the period (BR-CALC-11).
      income: items.incomes.map(({ amount, repeat }) => ({ amount, repeat })),
      fixedExpenses: items.fixedExpenses.map(({ amount, repeat }) => ({ amount, repeat })),
      savingTarget: items.savingTarget,
      // Oldest first, as they happened. An expense whose category the device
      // doesn't have yet still counts.
      expenses: expenseRows
        .map(({ amount, date, isBigPurchase }) => ({ amount, date, isBigPurchase }))
        .reverse(),
      extraIncome: extraIncome.map(({ amount, date }) => ({ amount, date })).reverse(),
    },
    expenses: listedExpenses(expenseRows),
    extraIncome,
  };
};

/**
 * Reads the records of the period containing a date, which the calculations
 * need (BR-CALC). Deleted rows are left out, and a period without a saving
 * target counts it as 0.
 * @returns The period's records, or null if no period contains the date.
 */
export const readPeriodRecords = (db: Database, date: IsoDate): PeriodRecords | null =>
  readPeriodView(db, date)?.records ?? null;

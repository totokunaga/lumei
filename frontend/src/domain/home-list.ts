// The list under the home screen's cards (BR-DSH-06): the period's planned
// items, then each day's heading and its expenses or extra income.
import type { IsoDate } from './date';
import { groupByDay } from './expense';
import type { Minor } from './money';

/** A record the list shows a row for: an expense or extra income. */
interface DayRecord {
  id: string;
  date: IsoDate;
  amount: Minor;
}

/** Which of home's lists shows under the cards (BR-DSH-06). */
export type HomeList = 'expenses' | 'income';

/** An entry of the home screen's list, of expenses `E` or extra income `I`. */
export type HomeListItem<E, I> =
  /** A day's heading, with the total of its records; `income` in the income list. */
  | { kind: 'day'; date: IsoDate; total: Minor; income: boolean }
  /** A record under its day's heading; `first` and `last` round its card's ends. */
  | { kind: 'expense'; expense: E; first: boolean; last: boolean }
  | { kind: 'income'; income: I; first: boolean; last: boolean }
  /** The period's planned income or fixed expenses, as one card opening their editor. */
  | { kind: 'planned'; of: 'income' | 'fixed-expenses' }
  /** What the list says without any day: no extra income, or no expenses yet. */
  | { kind: 'nothing' };

/**
 * Lists records by day for home's list (BR-DSH-06): each day's heading with
 * its total, then its records, in the order given.
 * @returns The headings and rows; none without records.
 */
const byDay = <E, I, T extends DayRecord>(
  records: readonly T[],
  income: boolean,
  row: (record: T, first: boolean, last: boolean) => HomeListItem<E, I>,
): HomeListItem<E, I>[] =>
  groupByDay([...records]).flatMap((day): HomeListItem<E, I>[] => [
    { kind: 'day', date: day.date, total: day.total, income },
    ...day.expenses.map((record, index) =>
      row(record, index === 0, index === day.expenses.length - 1),
    ),
  ]);

/** The entry of a list without any day. */
const NOTHING = { kind: 'nothing' } as const;

/**
 * Builds the list under home's cards (BR-DSH-06): each day's heading, then
 * its expenses or extra income, newest first. The income list starts with
 * the planned income, and the unfiltered expense list with the fixed
 * expenses, which have no day or category for a filter to match (BR-EXP-10);
 * either says so when it has no day. A filtered expense list shows only the
 * days it matches, and can be empty.
 * @param shown The list shown, the expenses the filter keeps (newest first),
 *   whether a filter is applied, and the extra income (newest first).
 * @returns The list's entries in order, e.g. the fixed expenses, "Today",
 *   and today's two expenses.
 */
export const homeListItems = <E extends DayRecord, I extends DayRecord>(shown: {
  list: HomeList;
  expenses: readonly E[];
  filtered: boolean;
  extraIncome: readonly I[];
}): HomeListItem<E, I>[] => {
  if (shown.list === 'expenses') {
    const days = byDay<E, I, E>(shown.expenses, false, (expense, first, last) => ({
      kind: 'expense',
      expense,
      first,
      last,
    }));
    if (shown.filtered) {
      return days;
    }
    return [{ kind: 'planned', of: 'fixed-expenses' }, ...(days.length > 0 ? days : [NOTHING])];
  }
  const days = byDay<E, I, I>(shown.extraIncome, true, (income, first, last) => ({
    kind: 'income',
    income,
    first,
    last,
  }));
  return [{ kind: 'planned', of: 'income' }, ...(days.length > 0 ? days : [NOTHING])];
};

/**
 * Names an entry of home's list, for the list to keep each row's identity.
 * @returns E.g. `day-expense-2026-11-03`, a record's ID, `planned-income`, or `nothing`.
 */
export const homeListKey = <E extends DayRecord, I extends DayRecord>(
  item: HomeListItem<E, I>,
): string => {
  switch (item.kind) {
    case 'day':
      return `day-${item.income ? 'income' : 'expense'}-${item.date}`;
    case 'expense':
      return item.expense.id;
    case 'income':
      return item.income.id;
    case 'planned':
      return `planned-${item.of}`;
    case 'nothing':
      return item.kind;
  }
};

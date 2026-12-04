// Repeating planned income and fixed expenses (BR-INC-07): how often one is
// paid or charged, and what that comes to in a period (BR-CALC-11).
import { addDays, dateParts, daysBetween, daysInMonth, type IsoDate, makeDate } from './date';
import type { Minor } from './money';
import { inPeriod, type Period } from './period';

/** The units a repeating item counts its interval in, in the order the editor offers them. */
export const REPEAT_UNITS = ['day', 'week', 'month'] as const;

/** What a repeating item counts its interval in (BR-INC-07). */
export type RepeatUnit = (typeof REPEAT_UNITS)[number];

/**
 * An item's charges, or for income its payments: on `from`, then every
 * `every` units after it (BR-INC-07).
 */
export interface Repeat {
  /** 1 to `REPEAT_EVERY_MAX`. */
  every: number;
  unit: RepeatUnit;
  from: IsoDate;
}

/**
 * A planned income item or fixed expense as the calculations need it.
 * `repeat: null` means once in each period.
 */
export interface PlannedAmount {
  /** The amount of one payment or charge, in minor units. */
  amount: Minor;
  repeat: Repeat | null;
}

/** The largest N of "every N days, weeks, or months" (BR-INC-07). */
export const REPEAT_EVERY_MAX = 99;

/**
 * A repeat as its three database columns store it, all null without one.
 * Read them with `parseRepeat`: a row pulled from the API is only as valid
 * as the API made it.
 */
export interface RepeatColumns {
  repeatEvery: number | null;
  repeatUnit: RepeatUnit | null;
  repeatFrom: string | null;
}

/**
 * Checks whether a text is a date that exists, e.g. not `2026-02-30`.
 * @returns True for a valid `YYYY-MM-DD` date.
 */
const isDate = (text: string): boolean => {
  try {
    dateParts(text);
    return true;
  } catch {
    return false;
  }
};

/**
 * Reads a repeat from where it is stored or typed: the database's or the
 * sync API's three columns, or the editor's fields (BR-INC-07).
 * @param every The N of "every N units"; a whole number from 1 to 99.
 * @param unit `'day'`, `'week'`, or `'month'`.
 * @param from The first charge, `YYYY-MM-DD`.
 * @returns The repeat when all three are valid, or null otherwise: an item
 *   counted once in each period.
 */
export const parseRepeat = (
  every: number | null,
  unit: string | null,
  from: string | null,
): Repeat | null => {
  const known = REPEAT_UNITS.find((candidate) => candidate === unit);
  return every !== null &&
    Number.isInteger(every) &&
    every >= 1 &&
    every <= REPEAT_EVERY_MAX &&
    known !== undefined &&
    from !== null &&
    isDate(from)
    ? { every, unit: known, from }
    : null;
};

/**
 * Turns a repeat into the three database columns that store it, the inverse
 * of `parseRepeat`.
 * @returns The columns, all null for no repeat.
 */
export const repeatColumns = (repeat: Repeat | null): RepeatColumns => ({
  repeatEvery: repeat?.every ?? null,
  repeatUnit: repeat?.unit ?? null,
  repeatFrom: repeat?.from ?? null,
});

/**
 * Picks a new repeat's first charge or payment for a period's item (BR-INC-07):
 * today when the period is the current one, and its first day otherwise.
 * @returns e.g. Nov 15 for November on Nov 15, and Oct 1 for October.
 */
export const defaultFirstCharge = (period: Period, today: IsoDate): IsoDate =>
  inPeriod(period, today) ? today : period.start;

/**
 * Finds the date of a monthly repeat's charge: `months` months after the
 * first, on its day of the month, or on the month's last day when the month
 * is shorter, as BR-PER-02 does for start days (BR-CALC-11).
 * @returns e.g. Feb 28, 2027 for 1 month after Jan 31, 2027.
 */
const monthsAfter = (from: IsoDate, months: number): IsoDate => {
  const { year, month, day } = dateParts(from);
  const index = year * 12 + (month - 1) + months;
  const y = Math.floor(index / 12);
  const m = (index % 12) + 1;
  return makeDate(y, m, Math.min(day, daysInMonth(y, m)));
};

/**
 * Counts a repeat's charges from its first up to a date, without stepping
 * through them, so a repeat that started long ago costs no more to count.
 * @returns How many charges fall on or before `date`: 0 before the first.
 */
const chargesThrough = ({ every, unit, from }: Repeat, date: IsoDate): number => {
  if (date < from) {
    return 0;
  }
  if (unit !== 'month') {
    return Math.floor(daysBetween(from, date) / (every * (unit === 'week' ? 7 : 1))) + 1;
  }
  const start = dateParts(from);
  const end = dateParts(date);
  const months = (end.year - start.year) * 12 + (end.month - start.month);
  // The last charge in or before the date's month, then the one before it if it falls after the date.
  const last = Math.floor(months / every);
  return monthsAfter(from, last * every) > date ? last : last + 1;
};

/**
 * Counts an item's charges or payments in a period (BR-CALC-11): 1 without a
 * repeat; with one, the charges on its first date and every N units after it
 * that fall from the period's start to its end, both included.
 * @returns e.g. 4 or 5 for a weekly repeat in a 30-day period, depending on
 *   its first date, and 0 for a period an every-2-months repeat skips or one
 *   that ends before the first charge.
 */
export const chargesIn = (period: Period, repeat: Repeat | null): number =>
  repeat === null
    ? 1
    : chargesThrough(repeat, period.end) - chargesThrough(repeat, addDays(period.start, -1));

/**
 * Works out what a planned income item or fixed expense comes to in a period
 * (BR-CALC-11).
 * @returns Its amount times its charges or payments in the period, in minor
 *   units, e.g. ¥2,000 for ¥500 a week in a period with 4 of its charges.
 */
export const periodAmount = (period: Period, item: PlannedAmount): Minor =>
  item.amount * chargesIn(period, item.repeat);

/**
 * Adds up a period's planned income or its fixed expenses, each at its
 * amount for the period (BR-CALC-11).
 * @returns The total in minor units, e.g. ¥200,000 for ¥100,000 every 2
 *   weeks from Nov 3 in Nov 1–30, or 0 without any.
 */
export const periodTotal = (period: Period, items: readonly PlannedAmount[]): Minor =>
  items.reduce((total, item) => total + periodAmount(period, item), 0);

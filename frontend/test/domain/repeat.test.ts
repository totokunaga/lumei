import type { Period } from '@/domain/period';
import {
  chargesIn,
  defaultFirstCharge,
  parseRepeat,
  periodAmount,
  type PlannedAmount,
  periodTotal,
  type Repeat,
  repeatColumns,
} from '@/domain/repeat';

const NOVEMBER: Period = { start: '2026-11-01', end: '2026-11-30' };
/** The spreadsheet's period, for start day 25 (BR-PER-01). */
const SHIFTED: Period = { start: '2026-10-25', end: '2026-11-24' };
/** A one-day period, to pin the date a charge falls on. */
const on = (date: string): Period => ({ start: date, end: date });

describe('chargesIn (BR-CALC-11)', () => {
  it.each<{ name: string; period: Period; repeat: Repeat | null; expected: number }>([
    { name: 'once without a repeat', period: NOVEMBER, repeat: null, expected: 1 },
    {
      name: '5 weekly charges in 30 days from the 1st',
      period: NOVEMBER,
      repeat: { every: 1, unit: 'week', from: '2026-11-01' },
      expected: 5,
    },
    {
      name: '4 weekly charges in 30 days from the 3rd',
      period: NOVEMBER,
      repeat: { every: 1, unit: 'week', from: '2026-11-03' },
      expected: 4,
    },
    {
      name: 'weekly charges from before the period, counting only those in it',
      period: NOVEMBER,
      repeat: { every: 1, unit: 'week', from: '2026-10-27' },
      expected: 4,
    },
    {
      name: 'every 2 weeks: Nov 3 and Nov 17',
      period: NOVEMBER,
      repeat: { every: 2, unit: 'week', from: '2026-11-03' },
      expected: 2,
    },
    {
      name: 'every 3 days from the 1st: the 1st to the 28th',
      period: NOVEMBER,
      repeat: { every: 3, unit: 'day', from: '2026-11-01' },
      expected: 10,
    },
    {
      name: 'every day since long ago, without stepping through the years',
      period: NOVEMBER,
      repeat: { every: 1, unit: 'day', from: '1900-01-01' },
      expected: 30,
    },
    {
      name: 'a monthly charge from the 31st on Feb 28 in a common year',
      period: on('2026-02-28'),
      repeat: { every: 1, unit: 'month', from: '2026-01-31' },
      expected: 1,
    },
    {
      name: 'no monthly charge from the 31st on Feb 28 in a leap year',
      period: on('2028-02-28'),
      repeat: { every: 1, unit: 'month', from: '2028-01-31' },
      expected: 0,
    },
    {
      name: 'a monthly charge from the 31st on Feb 29 in a leap year',
      period: on('2028-02-29'),
      repeat: { every: 1, unit: 'month', from: '2028-01-31' },
      expected: 1,
    },
    {
      name: 'a monthly charge from the 31st back on Mar 31 after February',
      period: on('2026-03-31'),
      repeat: { every: 1, unit: 'month', from: '2026-01-31' },
      expected: 1,
    },
    {
      name: 'every 2 months from Oct 15: none in November',
      period: NOVEMBER,
      repeat: { every: 2, unit: 'month', from: '2026-10-15' },
      expected: 0,
    },
    {
      name: 'every 2 months from Oct 15: one in December',
      period: { start: '2026-12-01', end: '2026-12-31' },
      repeat: { every: 2, unit: 'month', from: '2026-10-15' },
      expected: 1,
    },
    {
      name: 'none when the first charge is after the period',
      period: NOVEMBER,
      repeat: { every: 1, unit: 'week', from: '2026-12-05' },
      expected: 0,
    },
    {
      name: 'the charges from a first one inside the period: Nov 20 and Nov 27',
      period: NOVEMBER,
      repeat: { every: 1, unit: 'week', from: '2026-11-20' },
      expected: 2,
    },
    {
      name: 'weekly charges in a period across two months: Oct 27 to Nov 24',
      period: SHIFTED,
      repeat: { every: 1, unit: 'week', from: '2026-10-06' },
      expected: 5,
    },
    {
      name: 'a monthly charge on the shifted period’s first day',
      period: SHIFTED,
      repeat: { every: 1, unit: 'month', from: '2026-09-25' },
      expected: 1,
    },
    {
      name: 'a monthly charge on the shifted period’s last day',
      period: SHIFTED,
      repeat: { every: 1, unit: 'month', from: '2026-08-24' },
      expected: 1,
    },
    {
      name: 'two monthly charges when the period is longer than a month',
      period: { start: '2026-01-31', end: '2026-03-02' },
      repeat: { every: 1, unit: 'month', from: '2025-12-31' },
      expected: 2,
    },
  ])('counts $name', ({ period, repeat, expected }) => {
    expect(chargesIn(period, repeat)).toBe(expected);
  });
});

describe('periodAmount and periodTotal (BR-CALC-11)', () => {
  const weekly: PlannedAmount = {
    amount: 500,
    repeat: { every: 1, unit: 'week', from: '2026-11-03' },
  };
  const rent: PlannedAmount = { amount: 100_000, repeat: null };
  const everyOtherMonth: PlannedAmount = {
    amount: 1_200,
    repeat: { every: 2, unit: 'month', from: '2026-10-15' },
  };

  it.each([
    { name: 'a weekly ¥500 at ¥2,000 for its 4 charges', item: weekly, expected: 2_000 },
    { name: 'an item without a repeat at its amount', item: rent, expected: 100_000 },
    { name: 'an item at 0 in a period it skips', item: everyOtherMonth, expected: 0 },
  ])('prices $name', ({ item, expected }) => {
    expect(periodAmount(NOVEMBER, item)).toBe(expected);
  });

  it.each<{ name: string; items: PlannedAmount[]; expected: number }>([
    {
      name: 'every item at its amount for the period',
      items: [weekly, rent, everyOtherMonth],
      expected: 102_000,
    },
    {
      name: 'a salary of ¥100,000 every 2 weeks from Nov 3 at its 2 paydays (BR-INC-07)',
      items: [{ amount: 100_000, repeat: { every: 2, unit: 'week', from: '2026-11-03' } }],
      expected: 200_000,
    },
    { name: '0 without any', items: [], expected: 0 },
  ])('totals $name', ({ items, expected }) => {
    expect(periodTotal(NOVEMBER, items)).toBe(expected);
  });
});

describe('parseRepeat and repeatColumns (BR-INC-07)', () => {
  it.each<{ name: string; columns: Parameters<typeof parseRepeat>; expected: Repeat | null }>([
    {
      name: 'a repeat from three valid columns',
      columns: [2, 'week', '2026-11-03'],
      expected: { every: 2, unit: 'week', from: '2026-11-03' },
    },
    {
      name: 'the largest N, 99',
      columns: [99, 'day', '2026-11-03'],
      expected: { every: 99, unit: 'day', from: '2026-11-03' },
    },
    { name: 'null without a repeat', columns: [null, null, null], expected: null },
    {
      name: 'null for a rule missing its date',
      columns: [1, 'month', null],
      expected: null,
    },
    {
      name: 'null for a rule missing its N',
      columns: [null, 'month', '2026-11-03'],
      expected: null,
    },
    { name: 'null for N 0', columns: [0, 'day', '2026-11-03'], expected: null },
    { name: 'null for N 100', columns: [100, 'day', '2026-11-03'], expected: null },
    {
      name: 'null for a fractional N',
      columns: [1.5, 'day', '2026-11-03'],
      expected: null,
    },
    {
      name: 'null for an unknown unit',
      columns: [1, 'year', '2026-11-03'],
      expected: null,
    },
    {
      name: 'null for a date that doesn’t exist',
      columns: [1, 'week', '2026-02-30'],
      expected: null,
    },
    {
      name: 'null for a date in another format',
      columns: [1, 'week', '3 Nov 2026'],
      expected: null,
    },
  ])('reads $name', ({ columns, expected }) => {
    expect(parseRepeat(...columns)).toEqual(expected);
  });

  it.each([
    { name: 'a repeat', repeat: { every: 3, unit: 'month', from: '2026-01-31' } as const },
    { name: 'no repeat', repeat: null },
  ])('stores $name in columns it reads back', ({ repeat }) => {
    const { repeatEvery, repeatUnit, repeatFrom } = repeatColumns(repeat);

    expect(parseRepeat(repeatEvery, repeatUnit, repeatFrom)).toEqual(repeat);
  });
});

describe('defaultFirstCharge (BR-INC-07)', () => {
  it.each([
    { name: 'today in the current period', today: '2026-11-15', expected: '2026-11-15' },
    { name: 'the first day of a past period', today: '2026-12-02', expected: '2026-11-01' },
    { name: 'the first day of a period not started yet', today: '2026-10-31', expected: '2026-11-01' },
  ])('is $name', ({ today, expected }) => {
    expect(defaultFirstCharge(NOVEMBER, today)).toBe(expected);
  });
});

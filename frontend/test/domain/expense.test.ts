import type { PeriodRecords, TodayStatus } from '@/domain/calculations';
import { Fraction } from '@/domain/fraction';
import {
  allowanceUse,
  carriesBigPurchaseShare,
  clampSpentAt,
  expenseDate,
  formatDayHeading,
  formatExpenseClock,
  formatExpenseTime,
  groupByDay,
  isOverToday,
  leavesTodayOver,
  limitUse,
  todayUse,
  weekUse,
  periodUse,
} from '@/domain/expense';
import i18n from '@/i18n';

const now = new Date(2026, 10, 15, 12).getTime();

describe('expenseDate (BR-EXP-02)', () => {
  it.each([
    { name: 'the local date at noon', at: new Date(2026, 10, 15, 12), expected: '2026-11-15' },
    {
      name: 'the local date just before midnight',
      at: new Date(2026, 10, 15, 23, 59),
      expected: '2026-11-15',
    },
    {
      name: 'the next local date at midnight',
      at: new Date(2026, 10, 16, 0, 0),
      expected: '2026-11-16',
    },
  ])('returns $name', ({ at, expected }) => {
    expect(expenseDate(at.getTime())).toBe(expected);
  });
});

describe('clampSpentAt (BR-EXP-02)', () => {
  it.each([
    {
      name: 'an earlier moment as it is',
      chosen: new Date(2026, 10, 3, 8).getTime(),
      expected: new Date(2026, 10, 3, 8).getTime(),
    },
    { name: 'now for a later moment', chosen: now + 60_000, expected: now },
    {
      name: 'the first period’s start for an earlier day',
      chosen: new Date(2026, 9, 31, 22).getTime(),
      expected: new Date(2026, 10, 1).getTime(),
    },
    {
      name: 'a moment on the first period’s first day as it is',
      chosen: new Date(2026, 10, 1, 7).getTime(),
      expected: new Date(2026, 10, 1, 7).getTime(),
    },
  ])('returns $name', ({ chosen, expected }) => {
    expect(clampSpentAt(chosen, now, '2026-11-01')).toBe(expected);
  });
});

describe('isOverToday (BR-DSH-02)', () => {
  const status = (overrides: Partial<TodayStatus>): TodayStatus => ({
    daysLeft: 10,
    allowance: 1_000,
    spentToday: 0,
    remainingToday: 1_000,
    periodOverspend: 0,
    ...overrides,
  });

  it.each([
    { name: 'false with some of today left', today: status({}), expected: false },
    {
      name: 'false with exactly nothing left',
      today: status({ spentToday: 1_000, remainingToday: 0 }),
      expected: false,
    },
    {
      name: 'true when today is overspent',
      today: status({ spentToday: 1_200, remainingToday: -200 }),
      expected: true,
    },
    {
      name: 'true when the period is overspent',
      today: status({ allowance: 0, remainingToday: null, periodOverspend: 500 }),
      expected: true,
    },
  ])('returns $name', ({ today, expected }) => {
    expect(isOverToday(today)).toBe(expected);
  });
});

describe('formatExpenseTime (BR-DSH-06)', () => {
  it.each([
    {
      name: 'today with the time',
      at: new Date(2026, 10, 15, 9, 5),
      language: 'en',
      expected: 'Today, 9:05 AM',
    },
    {
      name: 'yesterday with the time',
      at: new Date(2026, 10, 14, 18, 40),
      language: 'en',
      expected: 'Yesterday, 6:40 PM',
    },
    {
      name: 'the date and time before that',
      at: new Date(2026, 10, 3, 18, 40),
      language: 'en',
      expected: 'Nov 3, 6:40 PM',
    },
    {
      name: 'today in Japanese',
      at: new Date(2026, 10, 15, 9, 5),
      language: 'ja',
      expected: '今日 9:05',
    },
    {
      name: 'an earlier date in French',
      at: new Date(2026, 10, 3, 18, 40),
      language: 'fr',
      expected: '3 nov., 18:40',
    },
  ])('describes $name', ({ at, language, expected }) => {
    expect(formatExpenseTime(at.getTime(), '2026-11-15', i18n.getFixedT(language), language)).toBe(
      expected,
    );
  });
});

describe('groupByDay (BR-DSH-06)', () => {
  it('groups expenses by date in their order, each day with its total', () => {
    const expenses = [
      { id: 'a', date: '2026-10-28', amount: 500 },
      { id: 'b', date: '2026-10-28', amount: 1_500 },
      { id: 'c', date: '2026-10-27', amount: 700 },
      { id: 'd', date: '2026-10-27', amount: 300 },
    ];

    expect(groupByDay(expenses)).toEqual([
      { date: '2026-10-28', total: 2_000, expenses: [expenses[0], expenses[1]] },
      { date: '2026-10-27', total: 1_000, expenses: [expenses[2], expenses[3]] },
    ]);
  });

  it('returns no days for no expenses', () => {
    expect(groupByDay([])).toEqual([]);
  });
});

describe('formatDayHeading (BR-DSH-06)', () => {
  it.each([
    { name: 'Today', date: '2026-11-15', language: 'en', expected: 'Today' },
    { name: 'Yesterday', date: '2026-11-14', language: 'en', expected: 'Yesterday' },
    { name: 'an earlier day', date: '2026-10-28', language: 'en', expected: 'October 28' },
    {
      name: 'a day of another year, with its year',
      date: '2025-12-30',
      language: 'en',
      expected: 'December 30, 2025',
    },
    { name: 'a Japanese date', date: '2026-10-28', language: 'ja', expected: '10月28日' },
    { name: 'a French date', date: '2026-10-28', language: 'fr', expected: '28 octobre' },
  ])('names $name', async ({ date, language, expected }) => {
    await i18n.changeLanguage(language);

    expect(formatDayHeading(date, '2026-11-15', i18n.t, language)).toBe(expected);
  });
});

describe('formatExpenseClock (BR-DSH-06)', () => {
  it.each([
    { language: 'en', expected: '12:30 PM' },
    { language: 'ja', expected: '12:30' },
    { language: 'fr', expected: '12:30' },
  ])('shows the time only in $language', ({ language, expected }) => {
    expect(formatExpenseClock(new Date(2026, 10, 15, 12, 30).getTime(), language)).toBe(expected);
  });
});

describe('allowanceUse (BR-DSH-01)', () => {
  it.each([
    { name: 'low with nothing spent', spent: 0, allowance: 10_000, use: 'low' },
    { name: 'low just under 65%', spent: 6_499, allowance: 10_000, use: 'low' },
    { name: 'high from 65%', spent: 6_500, allowance: 10_000, use: 'high' },
    { name: 'high just under 80%', spent: 7_999, allowance: 10_000, use: 'high' },
    { name: 'critical from 80%', spent: 8_000, allowance: 10_000, use: 'critical' },
    { name: 'critical over the allowance', spent: 12_000, allowance: 10_000, use: 'critical' },
    { name: 'critical without an allowance (BR-DSH-02)', spent: 0, allowance: 0, use: 'critical' },
  ])('is $name', ({ spent, allowance, use }) => {
    expect(allowanceUse(spent, allowance)).toBe(use);
  });
});

describe('limitUse (BR-CHT-02)', () => {
  it.each([
    { name: 'low below 90% of the limit', spent: 8_999, limit: 10_000, use: 'low' },
    { name: 'high from 90%', spent: 9_000, limit: 10_000, use: 'high' },
    { name: 'high at the limit', spent: 10_000, limit: 10_000, use: 'high' },
    { name: 'critical over the limit', spent: 10_001, limit: 10_000, use: 'critical' },
    { name: 'low with nothing spent against no limit', spent: 0, limit: 0, use: 'low' },
    { name: 'critical with spending against no limit', spent: 1, limit: 0, use: 'critical' },
  ])('is $name', ({ spent, limit, use }) => {
    expect(limitUse(spent, limit)).toBe(use);
  });
});

describe('todayUse (BR-DSH-01)', () => {
  const status = (spentToday: number, allowance: number, periodOverspend = 0) => ({
    daysLeft: 10,
    allowance,
    spentToday,
    remainingToday: periodOverspend > 0 ? null : allowance - spentToday,
    periodOverspend,
  });

  it.each([
    { name: 'the allowance band', status: status(7_000, 10_000), use: 'high' },
    { name: 'critical over the allowance', status: status(11_000, 10_000), use: 'critical' },
    {
      name: 'critical while the period is overspent',
      status: status(0, 0, 2_000),
      use: 'critical',
    },
  ])('is $name', ({ status: today, use }) => {
    expect(todayUse(today)).toBe(use);
  });
});

describe('leavesTodayOver (BR-DSH-02)', () => {
  // ¥150,000 to spend in November; on Nov 15, with 16 days left, ¥9,375 a day.
  const november = (expenses: { date: string; amount: number }[]): PeriodRecords => ({
    period: { start: '2026-11-01', end: '2026-11-30' },
    income: [{ amount: 300_000, repeat: null }],
    fixedExpenses: [{ amount: 100_000, repeat: null }],
    savingTarget: 50_000,
    expenses: expenses.map((expense) => ({ ...expense, isBigPurchase: false })),
    extraIncome: [],
  });

  it.each([
    { name: 'false without a period', records: null, expected: false },
    {
      name: 'false within today’s allowance',
      records: november([{ date: '2026-11-15', amount: 2_000 }]),
      expected: false,
    },
    {
      name: 'true over today’s allowance',
      records: november([{ date: '2026-11-15', amount: 10_000 }]),
      expected: true,
    },
    {
      name: 'true once the period is overspent',
      records: november([{ date: '2026-11-10', amount: 160_000 }]),
      expected: true,
    },
  ])('is $name', ({ records, expected }) => {
    expect(leavesTodayOver(records, '2026-11-15')).toBe(expected);
  });
});

describe('weekUse (BR-DSH-07)', () => {
  const status = (spent: number, allowance: number, periodOverspend = 0) => ({
    start: '2026-11-09',
    end: '2026-11-15',
    days: 7,
    daysLeft: 1,
    allowance,
    spent,
    remaining: periodOverspend > 0 ? null : allowance - spent,
    periodOverspend,
  });

  it.each([
    { name: 'the weekly allowance’s band', status: status(7_000, 10_000), use: 'high' },
    { name: 'critical over the weekly allowance', status: status(11_000, 10_000), use: 'critical' },
    { name: 'critical while the period is overspent', status: status(0, 0, 2_000), use: 'critical' },
  ])('is $name', ({ status: week, use }) => {
    expect(weekUse(week)).toBe(use);
  });
});

describe('periodUse (BR-DSH-07)', () => {
  const summary = (spentToDate: number, budget: number) => ({
    income: 300_000,
    fixedExpenses: 100_000,
    savingTarget: 50_000,
    budget,
    spentToDate,
    budgetLeft: budget - spentToDate,
    daysLeft: 16,
  });

  it.each([
    { name: 'the budget’s band', summary: summary(30_000, 150_000), use: 'low' },
    { name: 'amber from 65% of the budget', summary: summary(100_000, 150_000), use: 'high' },
    { name: 'critical once overspent (BR-DSH-02)', summary: summary(155_000, 150_000), use: 'critical' },
  ])('is $name', ({ summary: period, use }) => {
    expect(periodUse(period)).toBe(use);
  });
});

describe('carriesBigPurchaseShare (BR-CALC-05, BR-CHT-04)', () => {
  const lunch = { amount: 1_200, isBigPurchase: false };
  const sofa = { amount: 30_000, isBigPurchase: true };

  it.each([
    {
      name: 'false when the bar is the day’s other expenses',
      spending: Fraction.of(1_200),
      expenses: [lunch],
      expected: false,
    },
    {
      name: 'false for a day without expenses',
      spending: Fraction.ZERO,
      expenses: [],
      expected: false,
    },
    {
      name: 'true for a day with its share of a big purchase',
      spending: Fraction.of(4_200),
      expenses: [lunch, sofa],
      expected: true,
    },
    {
      name: 'true for a share of a fraction of a yen',
      spending: Fraction.of(3_601, 3),
      expenses: [lunch],
      expected: true,
    },
  ])('is $name', ({ spending, expenses, expected }) => {
    expect(carriesBigPurchaseShare(spending, expenses)).toBe(expected);
  });
});

import { chartGeometry, dayAt, recentDays } from '@/components/chart-geometry';
import { type PeriodRecords, progressChart } from '@/domain/calculations';

// A USD period of 4 days with a budget of $100.00: Nov 1 – Nov 4, today Nov 2.
const records: PeriodRecords = {
  period: { start: '2026-11-01', end: '2026-11-04' },
  income: [{ amount: 20_000, repeat: null }],
  fixedExpenses: [{ amount: 5_000, repeat: null }],
  savingTarget: 5_000,
  expenses: [
    { date: '2026-11-01', amount: 1_000, isBigPurchase: false },
    { date: '2026-11-02', amount: 4_000, isBigPurchase: false },
  ],
};

describe('chartGeometry (BR-CHT-01 to BR-CHT-03)', () => {
  const geometry = chartGeometry(progressChart(records, '2026-11-02', 'daysLeft'), 400, 116);

  it('centers each day across the width', () => {
    expect(geometry.x).toEqual([50, 150, 250, 350]);
  });

  it('stops the bars and spending line at today, while the limit runs on', () => {
    expect(geometry.shown).toBe(2);
    expect(geometry.bar.slice(2)).toEqual([0, 0]);
    expect(geometry.limit).toHaveLength(4);
    // After today, the spending line holds its last height.
    expect(geometry.cumulative[3]).toBe(geometry.cumulative[1]);
  });

  it('scales the lines together up to the highest, the limit at the end', () => {
    // $100 by the end, in the 100 points between the 12-point top margin and the baseline.
    expect(geometry.limit).toEqual([25, 50, 75, 100]);
    expect(geometry.cumulative.slice(0, 2)).toEqual([10, 50]);
  });

  it.each([
    {
      name: 'on the lines’ scale, never above spending so far',
      expenses: records.expenses,
      bars: [10, 40],
    },
    {
      name: 'at least 2 points for a small day’s spending',
      expenses: [
        { date: '2026-11-01', amount: 1_000, isBigPurchase: false },
        { date: '2026-11-02', amount: 10, isBigPurchase: false },
      ],
      bars: [10, 2],
    },
    {
      name: 'no taller than spending so far, even below 2 points',
      expenses: [{ date: '2026-11-01', amount: 10, isBigPurchase: false }],
      bars: [0.1, 0],
    },
  ])('scales the bars $name', ({ expenses, bars }) => {
    const chart = progressChart({ ...records, expenses }, '2026-11-02', 'daysLeft');
    const scaled = chartGeometry(chart, 400, 116);

    expect(scaled.bar[0]).toBeCloseTo(bars[0]);
    expect(scaled.bar[1]).toBeCloseTo(bars[1]);
    scaled.bar.slice(0, scaled.shown).forEach((bar, day) => {
      expect(bar).toBeLessThanOrEqual(scaled.cumulative[day] + 1e-9);
    });
  });

  it('keeps a few points under the baseline, so a line along it isn’t cut off', () => {
    expect(geometry.baseline).toBe(112);
  });

  it('draws nothing for a width of 0, without failing', () => {
    expect(chartGeometry(progressChart(records, '2026-11-02', 'daysLeft'), 0, 112).x).toEqual([
      0, 0, 0, 0,
    ]);
  });
});

describe('recentDays (BR-CHT-06)', () => {
  // A 10-day period, Nov 1 – Nov 10, with a budget of $100.00.
  const period: PeriodRecords = { ...records, period: { start: '2026-11-01', end: '2026-11-10' } };

  it.each([
    { name: 'the 5 days ending today', today: '2026-11-08', from: '2026-11-04', to: '2026-11-08' },
    {
      name: 'the first 5 days on day 2, the limit after today',
      today: '2026-11-02',
      from: '2026-11-01',
      to: '2026-11-05',
    },
    {
      name: 'the last 5 days on the last day',
      today: '2026-11-10',
      from: '2026-11-06',
      to: '2026-11-10',
    },
  ])('keeps $name', ({ today, from, to }) => {
    const days = recentDays(progressChart(period, today, 'daysLeft')).days;

    expect(days).toHaveLength(5);
    expect(days[0].date).toBe(from);
    expect(days[4].date).toBe(to);
  });

  it('fits the amount axis to those days alone', () => {
    const chart = progressChart(period, '2026-11-02', 'daysLeft');

    // $50 by Nov 5, the highest in view, reaches the top: 100 points.
    expect(chartGeometry(recentDays(chart), 400, 116).limit[4]).toBe(100);
    expect(chartGeometry(chart, 400, 116).limit[4]).toBe(50);
  });

  it('keeps a period of 5 days or fewer whole', () => {
    expect(recentDays(progressChart(records, '2026-11-02', 'daysLeft')).days).toHaveLength(4);
  });
});

describe('dayAt (BR-CHT-04)', () => {
  it.each([
    { name: 'the first day at the left edge', x: 0, expected: 0 },
    { name: 'the day whose column holds the point', x: 75, expected: 2 },
    { name: 'the last day at the right edge', x: 300, expected: 9 },
    { name: 'the first day left of the chart', x: -4, expected: 0 },
    { name: 'the last day right of the chart', x: 320, expected: 9 },
  ])('finds $name', ({ x, expected }) => {
    expect(dayAt(x, 300, 10)).toBe(expected);
  });

  it.each([
    { name: 'without days', width: 300, count: 0 },
    { name: 'before the chart has a width', width: 0, count: 10 },
  ])('finds none $name', ({ width, count }) => {
    expect(dayAt(10, width, count)).toBe(-1);
  });
});

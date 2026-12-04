import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ScrollView } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import HomeScreen from '@/app/(tabs)/index';
import * as motion from '@/components/motion';
import { notifyChange } from '@/db/changes';
import { database, openUserDatabase } from '@/db/client';
import { newId } from '@/db/ids';
import { addExpense, ensureCurrentPeriod, readCategories } from '@/db/records';
import i18n from '@/i18n';

import {
  type ExpenseFixture,
  finishedSetup,
  savedExpenses,
  syncedRecords,
} from '../../helpers/account';
import { testUser } from '../../helpers/api';
import { countStatements } from '../../helpers/database';

// Only the clock is fake, at noon on Nov 15, 2026: the period is November, with 16 days left.
const NOW = new Date(2026, 10, 15, 12);
const TIMERS = [
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'setImmediate',
  'clearImmediate',
  'queueMicrotask',
  'nextTick',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'requestIdleCallback',
  'cancelIdleCallback',
  'performance',
  'hrtime',
] as const;

const renderHome = () =>
  render(
    <SafeAreaProvider
      initialMetrics={{
        frame: { x: 0, y: 0, width: 390, height: 844 },
        insets: { top: 0, left: 0, right: 0, bottom: 0 },
      }}
    >
      <GestureHandlerRootView>
        <HomeScreen />
      </GestureHandlerRootView>
    </SafeAreaProvider>,
  );

/**
 * Checks that a number is shown with its label, as a screen reader reads it
 * (BR-NFR-07), e.g. "Budget left: ¥106,000".
 */
const expectShown = (label: string, value: string) => {
  // Spent today and the daily allowance read as one element: "Spent today: ¥0, Daily allowance: ¥9,375".
  const text = `${label}: ${value}`.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // A number can show twice, e.g. spending to date on the period card and in its summary.
  expect(screen.getAllByLabelText(new RegExp(`(^|, )${text}(,|$)`))[0]).toBeOnTheScreen();
};

describe('HomeScreen', () => {
  beforeAll(() => i18n.changeLanguage('en'));
  beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: [...TIMERS] }));
  afterEach(() => jest.useRealTimers());

  // The default setup: ¥300,000 income, ¥100,000 fixed, ¥50,000 target, so a ¥150,000 budget.
  it.each<{ name: string; expenses: ExpenseFixture[]; expected: Record<string, string> }>([
    {
      name: 'the whole budget spread over the days left before any expense (BR-CALC-03)',
      expenses: [],
      expected: {
        'Remaining today': '¥9,375',
        'Daily allowance': '¥9,375',
        'Spent today': '¥0',
        'Spent so far': '¥0',
        'Remaining this period (16 days)': '¥150,000',
      },
    },
    {
      name: 'today’s spending, earlier days, and big purchases (BR-CALC-03, BR-CALC-04, BR-CALC-08)',
      expenses: [
        { amount: 10_000, date: '2026-11-10' },
        { amount: 32_000, date: '2026-11-12', isBigPurchase: true },
        { amount: 2_000, date: '2026-11-15' },
      ],
      expected: {
        'Remaining today': '¥4,750',
        'Daily allowance': '¥6,750',
        'Spent today': '¥2,000',
        'Spent so far': '¥44,000',
        'Remaining this period (16 days)': '¥106,000',
      },
    },
    {
      name: 'remaining today below 0 as a negative amount (BR-DSH-02)',
      expenses: [{ amount: 10_000, date: '2026-11-15' }],
      expected: { 'Remaining today': '-¥625', 'Spent today': '¥10,000' },
    },
    {
      name: 'the period’s overspend instead of remaining today, and no allowance (BR-DSH-02)',
      expenses: [
        { amount: 140_000, date: '2026-11-10' },
        { amount: 15_000, date: '2026-11-15' },
      ],
      expected: {
        'Over for this period': '-¥5,000',
        'Daily allowance': '¥0',
        'Remaining this period (16 days)': '-¥5,000',
      },
    },
  ])('shows $name', async ({ expenses, expected }) => {
    await finishedSetup();
    await savedExpenses(expenses);
    await openUserDatabase(testUser.id);

    await renderHome();

    for (const [label, value] of Object.entries(expected)) {
      expectShown(label, value);
    }
    // The period's name is the title, which opens its summary (BR-PER-06, BR-DSH-03);
    // with no other period, there are no arrows.
    expect(screen.getByRole('button', { name: 'November 2026' })).toBeOnTheScreen();
    expect(screen.queryByLabelText('Previous period')).toBeNull();
    expect(screen.queryByLabelText('Next period')).toBeNull();
  });

  it('shows today, this week, and the period side by side (BR-DSH-07)', async () => {
    await finishedSetup();
    await savedExpenses([
      { amount: 3_000, date: '2026-11-08' },
      { amount: 1_000, date: '2026-11-10' },
      { amount: 2_000, date: '2026-11-15' },
    ]);
    await openUserDatabase(testUser.id);
    const errors = jest.spyOn(console, 'error');
    await renderHome();
    // The cards' pager and the chart's are siblings, so their keys must differ.
    const messages = errors.mock.calls.map((call) => call.map(String).join(' '));
    expect(messages.filter((message) => message.includes('same key'))).toEqual([]);
    errors.mockRestore();

    // Each card's title, above it, says how many days are left, today included;
    // Nov 15, 2026 is the week's Sunday. Inside the cards, only the overspend has a label.
    expect(screen.getByRole('header', { name: 'Today' })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'This week (1 day left)' })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: 'This period (16 days left)' })).toBeOnTheScreen();
    expect(screen.queryByText('Remaining today')).toBeNull();
    // (150,000 − 3,000 before Monday) × 7 / 22 days from Monday = 46,772.7…; ¥3,000 spent since.
    expectShown('Remaining this week (1 day)', '¥43,772');
    expectShown('Spent this week', '¥3,000');
    expectShown('Weekly allowance', '¥46,772');
    expectShown('Remaining this period (16 days)', '¥144,000');
    expectShown('Budget', '¥150,000');
    // Its dots switch between them, today first.
    expect(screen.getByRole('tab', { name: 'Show Today' })).toBeSelected();
    // The summary is a sheet the title opens, not part of any card (BR-DSH-03).
    expect(screen.queryByText('Planned income')).toBeNull();
  });

  it('floats the card in view as a thin bar, swiped like the cards, once they scroll away (BR-DSH-08)', async () => {
    await finishedSetup();
    await openUserDatabase(testUser.id);
    await renderHome();
    const cards = screen.getByTestId('status-cards');
    await fireEvent(cards, 'layout', {
      nativeEvent: { layout: { x: 0, y: 60, width: 342, height: 300 } },
    });
    /** Scrolls the home list to `y`, as a finger would. */
    const scrollTo = (y: number) =>
      fireEvent.scroll(screen.getByTestId('home-list'), {
        nativeEvent: {
          contentOffset: { x: 0, y },
          contentSize: { width: 390, height: 3000 },
          layoutMeasurement: { width: 390, height: 844 },
        },
      });
    const remaining = 'Remaining today: ¥9,375';

    // Only the card while it is in view.
    await scrollTo(200);
    expect(screen.getAllByLabelText(remaining)).toHaveLength(1);

    // Past it, the bar shows the same number again under the card's title, with its ring.
    await scrollTo(400);
    expect(screen.getAllByLabelText(remaining)).toHaveLength(2);
    expect(screen.getAllByLabelText(/^Spent today: ¥0, Daily allowance: ¥9,375/)).toHaveLength(2);
    expect(screen.getAllByText('Today')).toHaveLength(2);
    expect(screen.getByText('This week')).toBeOnTheScreen();
    expect(screen.getByText('This period')).toBeOnTheScreen();

    // Swiping the bar to the period's card moves the cards there too. Jest's
    // window is 750 points wide, so a card and its gap are 750 − 2 × 24 + 12.
    let bar = screen.getAllByLabelText(remaining).at(-1)!;
    while (bar.type !== 'RCTScrollView') {
      bar = bar.parent!;
    }
    await fireEvent(bar, 'momentumScrollEnd', {
      nativeEvent: { contentOffset: { x: 2 * 714, y: 0 } },
    });
    expect(screen.getByRole('tab', { name: 'Show This period' })).toBeSelected();

    // Tapping it scrolls back up to the cards, which then show the same card.
    const scrolled = jest.spyOn(ScrollView.prototype, 'scrollTo');
    await act(async () => {});
    scrolled.mockClear();
    await fireEvent.press(
      screen.getByRole('button', { name: 'Remaining this period (16 days): ¥150,000' }),
    );
    expect(scrolled).toHaveBeenCalledWith(expect.objectContaining({ y: 0 }));
    scrolled.mockRestore();

    // Back at the top, it goes.
    await scrollTo(0);
    expect(screen.queryByText('This period')).toBeNull();
    expect(screen.getAllByLabelText(remaining)).toHaveLength(1);
  });

  it('pulses only the ring in view, on the cards or the floating bar (BR-DSH-07, BR-DSH-08)', async () => {
    jest.spyOn(motion, 'useReduceMotion').mockReturnValue(false);
    await finishedSetup();
    await openUserDatabase(testUser.id);
    await renderHome();
    /** Counts the rings' pulses: outlines whose radius moves (the chart, not laid out here, has none). */
    const pulses = () =>
      screen
        .queryAllByTestId('skia-circle')
        .filter((circle) => circle.props.style === 'stroke' && typeof circle.props.r === 'object')
        .length;

    // Today's ring only, of the three cards' rings.
    expect(pulses()).toBe(1);

    await fireEvent.press(screen.getByRole('tab', { name: 'Show This week' }));
    expect(pulses()).toBe(1);

    // Once the cards scroll away, the floating bar's ring pulses instead of the card's.
    await fireEvent(screen.getByTestId('status-cards'), 'layout', {
      nativeEvent: { layout: { x: 0, y: 60, width: 342, height: 300 } },
    });
    await fireEvent.scroll(screen.getByTestId('home-list'), {
      nativeEvent: {
        contentOffset: { x: 0, y: 400 },
        contentSize: { width: 390, height: 3000 },
        layoutMeasurement: { width: 390, height: 844 },
      },
    });
    expect(screen.getByText('This week')).toBeOnTheScreen();
    expect(pulses()).toBe(1);
  });

  it('updates as soon as an expense is saved (BR-DSH-04, BR-NFR-04)', async () => {
    await finishedSetup();
    const db = await openUserDatabase(testUser.id);
    await renderHome();
    expectShown('Remaining today', '¥9,375');

    const [category] = readCategories(db);
    await act(() =>
      addExpense(
        database(),
        { amount: 1_200, categoryId: category.id, spentAt: NOW.getTime(), isBigPurchase: false },
        newId(),
        NOW.getTime(),
      ),
    );

    expectShown('Remaining today', '¥8,175');
    expectShown('Spent today', '¥1,200');
  });

  it('reads the period’s records again in 9 SQL statements after a write (BR-DSH-04)', async () => {
    await finishedSetup();
    await savedExpenses([{ amount: 1_000, date: '2026-11-10' }]);
    await openUserDatabase(testUser.id);
    await renderHome();

    const statements = await countStatements(() => act(() => notifyChange('sync')));

    expect(statements).toBe(9);
  });

  it('lists the period’s expenses, newest first (BR-DSH-06)', async () => {
    await finishedSetup();
    await savedExpenses([
      { amount: 32_000, date: '2026-11-12', isBigPurchase: true },
      { amount: 2_000, date: '2026-11-15' },
      { amount: 800, date: '2026-11-14' },
    ]);
    await syncedRecords();
    await openUserDatabase(testUser.id);

    await renderHome();

    // Each is one element to screen readers, read in list order.
    expect(
      screen.getAllByLabelText(/^Eat Out, /).map((row) => row.props.accessibilityLabel),
    ).toEqual([
      'Eat Out, ¥2,000, Today, 12:00 PM',
      'Eat Out, ¥800, Yesterday, 12:00 PM',
      'Eat Out, ¥32,000, Nov 12, 12:00 PM, big purchase',
    ]);
    expect(screen.getByText('Big purchase')).toBeOnTheScreen();
    // The fixed expenses, then each day, have a heading with their total; the rows show only their time (BR-DSH-06).
    const dayHeadings = screen
      .getAllByRole('header')
      .map((h) => h.props.accessibilityLabel)
      .filter((label) => label?.endsWith('in total') && !label.startsWith('Spending by category'));
    expect(dayHeadings).toEqual([
      'Fixed expenses: ¥100,000 in total',
      'Today: ¥2,000 in total',
      'Yesterday: ¥800 in total',
      'November 12: ¥32,000 in total',
    ]);
    expect(screen.getAllByText('12:00 PM')).toHaveLength(3);
  });

  it('totals every expense of a day under its heading', async () => {
    await finishedSetup();
    await savedExpenses([
      { amount: 500, date: '2026-11-15' },
      { amount: 1_500, date: '2026-11-15' },
      { amount: 700, date: '2026-11-13' },
    ]);
    await openUserDatabase(testUser.id);

    await renderHome();

    expect(screen.getByLabelText('Today: ¥2,000 in total')).toBeOnTheScreen();
    expect(screen.getByLabelText('November 13: ¥700 in total')).toBeOnTheScreen();
  });

  it('shows a new expense as soon as it is saved (BR-DSH-04)', async () => {
    await finishedSetup();
    await savedExpenses([{ amount: 800, date: '2026-11-14' }]);
    const db = await openUserDatabase(testUser.id);
    await renderHome();

    const [, konbini] = readCategories(db);
    await act(() =>
      addExpense(
        database(),
        { amount: 450, categoryId: konbini.id, spentAt: NOW.getTime(), isBigPurchase: false },
        newId(),
        NOW.getTime(),
      ),
    );

    // FlashList lays rows out by position, not by tree order, so the order is checked above.
    expect(
      await screen.findByLabelText('Konbini, ¥450, Today, 12:00 PM, Not synced yet'),
    ).toBeOnTheScreen();
    expect(
      screen.getByLabelText('Eat Out, ¥800, Yesterday, 12:00 PM, Not synced yet'),
    ).toBeOnTheScreen();
  });

  it('marks the expenses that haven’t synced, and the ones that couldn’t (BR-OFF-04)', async () => {
    await finishedSetup();
    const [failed] = await savedExpenses([
      { amount: 700, date: '2026-11-13' },
      { amount: 800, date: '2026-11-14' },
    ]);
    await syncedRecords({ failedId: failed });
    await savedExpenses([{ amount: 2_000, date: '2026-11-15' }]);
    await openUserDatabase(testUser.id);

    await renderHome();

    expect(
      screen.getAllByLabelText(/^Eat Out, /).map((row) => row.props.accessibilityLabel),
    ).toEqual([
      'Eat Out, ¥2,000, Today, 12:00 PM, Not synced yet',
      'Eat Out, ¥800, Yesterday, 12:00 PM',
      "Eat Out, ¥700, Nov 13, 12:00 PM, Couldn't sync",
    ]);
  });

  it.each([
    {
      name: 'met its target',
      october: 120_000,
      saved: '¥80,000',
      verdict: 'Met the saving target of ¥50,000',
    },
    {
      name: 'missed its target',
      october: 180_000,
      saved: '¥20,000',
      verdict: '¥30,000 short of the saving target of ¥50,000',
    },
  ])('steps back to a past period that $name, and forward again (BR-HIS-01, BR-HIS-02)', async ({ october, saved, verdict }) => {
    // Set up in October, with one expense then; it's now November.
    jest.setSystemTime(new Date(2026, 9, 15, 12));
    await finishedSetup();
    await savedExpenses([{ amount: october, date: '2026-10-20' }]);
    jest.setSystemTime(NOW);
    const db = await openUserDatabase(testUser.id);
    ensureCurrentPeriod(db, '2026-11-15', NOW.getTime());
    await renderHome();
    expect(screen.queryByLabelText('Next period')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Previous period'));

    expect(screen.getByRole('button', { name: 'October 2026' })).toBeOnTheScreen();
    // ¥300,000 income − ¥100,000 fixed − the October expense.
    expect(screen.getByLabelText(`Saved: ${saved}, ${verdict}`)).toBeOnTheScreen();
    expect(screen.getByLabelText(new RegExp(`^Eat Out, ¥${(october).toLocaleString('en')}, Oct 20`))).toBeOnTheScreen();
    // Expenses are added to today, so a past period doesn't offer it; there's no earlier period.
    expect(screen.queryByLabelText('Add expense')).toBeNull();
    expect(screen.queryByLabelText('Previous period')).toBeNull();

    await fireEvent.press(screen.getByLabelText('Next period'));

    expect(screen.getByRole('button', { name: 'November 2026' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Add expense')).toBeOnTheScreen();
    expectShown('Remaining today', '¥9,375');
  });

  it('starts the expense list with the fixed expenses, hidden by a filter (BR-DSH-06, BR-EXP-10)', async () => {
    await finishedSetup();
    await savedExpenses([
      { amount: 2_000, date: '2026-11-15' },
      { amount: 30_000, date: '2026-11-14', isBigPurchase: true },
    ]);
    await openUserDatabase(testUser.id);
    await renderHome();

    expect(screen.getByLabelText('Fixed expenses: ¥100,000 in total')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'House Rent, ¥100,000' })).toBeOnTheScreen();

    // Fixed expenses have no category and aren't big purchases, so a filter leaves them out.
    await fireEvent.press(screen.getByRole('button', { name: 'Big purchases' }));
    expect(screen.queryByRole('button', { name: 'House Rent, ¥100,000' })).toBeNull();
  });

  it('says so when the period has no expenses yet', async () => {
    await finishedSetup();
    await openUserDatabase(testUser.id);

    await renderHome();

    expect(screen.getByText('No expenses yet this period.')).toBeOnTheScreen();
  });

  it('says so when no period covers today', async () => {
    await openUserDatabase(testUser.id);

    await renderHome();

    expect(screen.getByText('No period covers today yet.')).toBeOnTheScreen();
    expect(screen.queryByLabelText('Add expense')).toBeNull();
  });
});

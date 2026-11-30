// The period's summary, a sheet the home screen's title opens (BR-DSH-03).
import { fireEvent, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { renderRouter } from 'expo-router/testing-library';

import { useAuth } from '@/auth/store';
import { database } from '@/db/client';
import { readPeriodOn } from '@/db/records';
import { useLocalData } from '@/db/store';
import i18n from '@/i18n';

import { type ExpenseFixture, finishedSetup, savedExpenses } from '../../../helpers/account';
import { json, mockApi, storedSessionFor, syncApi, testUser } from '../../../helpers/api';
import { routes } from '../../../helpers/routes';

// Only the clock is fake, at noon on Nov 15, 2026: the period is November, with 16 days left.
const NOW = new Date(2026, 10, 15, 12);
const TIMERS = [
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate',
  'queueMicrotask', 'nextTick', 'requestAnimationFrame', 'cancelAnimationFrame',
  'requestIdleCallback', 'cancelIdleCallback', 'performance', 'hrtime',
] as const;

/**
 * Signs in to the default setup (¥300,000 income, ¥100,000 fixed, ¥50,000
 * target: a ¥150,000 budget), made in `setupAt`, with the expenses, and
 * opens home.
 */
const openHome = async (expenses: ExpenseFixture[], setupAt: Date = NOW) => {
  jest.setSystemTime(setupAt);
  await SecureStore.setItemAsync('lumei.session', JSON.stringify(storedSessionFor()));
  await finishedSetup();
  await savedExpenses(expenses);
  jest.setSystemTime(NOW);
  mockApi({ ...syncApi, 'GET /me': json(200, testUser) });
  await renderRouter(routes, { initialUrl: '/' });
};

describe('PeriodSummaryScreen (BR-DSH-03)', () => {
  beforeAll(() => i18n.changeLanguage('en'));
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: [...TIMERS] });
    useAuth.setState({ status: 'restoring', session: null });
    useLocalData.setState({ status: 'closed', userId: null, setupCompleted: false });
  });
  afterEach(() => jest.useRealTimers());

  it.each<{ name: string; expenses: ExpenseFixture[]; expected: string[]; flow: string }>([
    {
      name: 'the current period’s totals, budget left, and days left (BR-CALC-08, BR-CALC-01)',
      expenses: [
        { amount: 10_000, date: '2026-11-10' },
        { amount: 32_000, date: '2026-11-12', isBigPurchase: true },
        { amount: 2_000, date: '2026-11-15' },
      ],
      expected: [
        'Planned income: ¥300,000',
        'Fixed expenses: ¥100,000',
        'Saving target: ¥50,000',
        'Spent so far: ¥44,000',
        'Budget left: ¥106,000',
        '16 days left',
      ],
      // Of ¥300,000: ¥100,000 fixed, ¥50,000 target, ¥44,000 spent, ¥106,000 left.
      flow: 'Fixed expenses 33%, Spent so far 15%, Budget left 35%, Saving target 17%',
    },
    {
      name: 'the budget left below 0 once the period is overspent (BR-DSH-02)',
      expenses: [{ amount: 155_000, date: '2026-11-10' }],
      expected: ['Budget left: -¥5,000'],
      // Nothing left: of ¥305,000, ¥100,000 fixed, ¥50,000 target, ¥155,000 spent.
      flow: 'Fixed expenses 33%, Spent so far 51%, Saving target 16%',
    },
  ])('opens from the home screen’s title, showing $name', async ({ expenses, expected, flow }) => {
    await openHome(expenses);

    await fireEvent.press(await screen.findByRole('button', { name: 'November 2026' }));

    expect(await screen.findByRole('header', { name: 'November 2026' })).toBeOnTheScreen();
    expect(screen).toHavePathname(`/period/${readPeriodOn(database(), '2026-11-15')!.id}/summary`);
    expect(screen.getByText('Nov 1 – Nov 30')).toBeOnTheScreen();
    for (const label of expected) {
      expect(screen.getByLabelText(label)).toBeOnTheScreen();
    }
    // Where the income goes, as the bar splits it.
    expect(screen.getByRole('image', { name: flow })).toBeOnTheScreen();
  });

  it('shows a past period’s totals as they stood at its end, and opens its editors (BR-HIS-01, BR-HIS-03)', async () => {
    // Set up in October, with one expense then; it's now November.
    await openHome([{ amount: 120_000, date: '2026-10-20' }], new Date(2026, 9, 15, 12));
    await fireEvent.press(await screen.findByLabelText('Previous period'));

    await fireEvent.press(screen.getByRole('button', { name: 'October 2026' }));

    expect(await screen.findByRole('header', { name: 'October 2026' })).toBeOnTheScreen();
    expect(screen.getByLabelText('Spent: ¥120,000')).toBeOnTheScreen();
    // A period that has ended has no budget or days left to show.
    expect(screen.queryByLabelText(/^Budget left/)).toBeNull();
    expect(screen.queryByLabelText(/days? left$/)).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Saving target: ¥50,000' }));
    expect(await screen.findByText(/^For Oct 1 – Oct 31\./)).toBeOnTheScreen();
  });

  it('closes back to home', async () => {
    await openHome([]);
    await fireEvent.press(await screen.findByRole('button', { name: 'November 2026' }));
    await screen.findByLabelText('Planned income: ¥300,000');

    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));

    expect(screen).toHavePathname('/');
  });
});

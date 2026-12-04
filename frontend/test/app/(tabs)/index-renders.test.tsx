// Home's expense rows are memoized (see "Lists" in the frontend's CLAUDE.md):
// a change elsewhere on the screen, e.g. another status card or the floating
// bar, must not render them again. The row is wrapped to count its renders,
// with the same props check as the real one.
import { fireEvent, render, screen } from '@testing-library/react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';

import HomeScreen from '@/app/(tabs)/index';
import { openUserDatabase } from '@/db/client';
import i18n from '@/i18n';

import { finishedSetup, savedExpenses } from '../../helpers/account';
import { testUser } from '../../helpers/api';

const mockRowRendered = jest.fn();
jest.mock('@/components/expense-row', () => {
  const actual = jest.requireActual('@/components/expense-row');
  const { memo } = jest.requireActual('react');
  const Row = actual.ExpenseRow.type;
  return {
    ...actual,
    ExpenseRow: memo((props: object) => {
      mockRowRendered();
      return Row(props);
    }, actual.ExpenseRow.compare),
  };
});

// Only the clock is fake, at noon on Nov 15, 2026, as in index.test.tsx.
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

describe('HomeScreen’s expense rows', () => {
  beforeAll(() => i18n.changeLanguage('en'));
  beforeEach(() => jest.useFakeTimers({ now: NOW, doNotFake: [...TIMERS] }));
  afterEach(() => jest.useRealTimers());

  it.each([
    {
      name: 'another status card is shown (BR-DSH-07)',
      change: () => fireEvent.press(screen.getByRole('tab', { name: 'Show This week' })),
      shown: () => expect(screen.getByRole('tab', { name: 'Show This week' })).toBeSelected(),
    },
    {
      name: 'the floating bar comes in (BR-DSH-08)',
      change: async () => {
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
      },
      shown: () => expect(screen.getAllByLabelText(/^Remaining today: /)).toHaveLength(2),
    },
  ])('aren’t rendered again when $name', async ({ change, shown }) => {
    await finishedSetup();
    await savedExpenses([
      { amount: 800, date: '2026-11-15' },
      { amount: 1_200, date: '2026-11-14' },
      { amount: 3_000, date: '2026-11-12' },
    ]);
    await openUserDatabase(testUser.id);
    await renderHome();
    expect(screen.getAllByLabelText(/^Eat Out, /)).toHaveLength(3);
    mockRowRendered.mockClear();

    await change();

    shown();
    expect(mockRowRendered).toHaveBeenCalledTimes(0);
  });
});

// A period's planned income: its list, and the sheet that adds, edits, or
// deletes one item, with its icon (BR-INC-01, BR-INC-03 to BR-INC-05, BR-INC-07).
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import * as SecureStore from 'expo-secure-store';
import { renderRouter } from 'expo-router/testing-library';
import { createGestureController } from 'react-native-gesture-handler/jest-utils';

import { useAuth } from '@/auth/store';
import { database } from '@/db/client';
import { readPeriodItems, readPeriodOn } from '@/db/records';
import { useLocalData } from '@/db/store';
import type { SetupChoices } from '@/domain/setup';
import i18n from '@/i18n';

import { finishedSetup } from '../../../helpers/account';
import { json, mockApi, storedSessionFor, syncApi, testUser } from '../../../helpers/api';
import { routes } from '../../../helpers/routes';

jest.mock('expo-haptics', () => ({
  notificationAsync: jest.fn(),
  impactAsync: jest.fn(),
  selectionAsync: jest.fn(),
  NotificationFeedbackType: { Success: 'success', Warning: 'warning' },
  ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
}));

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

/**
 * Opens home with the default setup (¥300,000 Salary, ¥100,000 fixed,
 * ¥50,000 target: ¥9,375 a day), then the planned income from the card in
 * the Income list (BR-DSH-06).
 */
const openList = async (overrides: Partial<SetupChoices> = {}) => {
  await SecureStore.setItemAsync('lumei.session', JSON.stringify(storedSessionFor()));
  await finishedSetup(overrides);
  mockApi({ ...syncApi, 'GET /me': json(200, testUser) });
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(await screen.findByText('Income'));
  await fireEvent.press(await screen.findByRole('button', { name: /^Salary, ¥300,000/ }));
  await screen.findByText(/^For Nov 1 – Nov 30\./);
};

/** Opens an item's sheet from the list by its row's label. */
const openItem = async (label: string) => {
  await fireEvent.press(screen.getByLabelText(label));
  await screen.findByText('Edit planned income');
};

/** Saves the sheet, and waits for the list. */
const save = async () => {
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(screen).toHavePathname(expect.stringMatching(/^\/period\/[^/]+\/income$/)),
  );
};

/** Closes the list, and checks today's allowance on home. */
const expectAllowance = async (amount: string) => {
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(await screen.findByLabelText(new RegExp(`Daily allowance: ${amount}`))).toBeOnTheScreen();
};

/** Reads the names of the current period's planned income items, in order. */
const stored = () => {
  const db = database();
  return readPeriodItems(db, readPeriodOn(db, '2026-11-15')!.id)!.incomes.map((item) => item.name);
};

describe('Period planned income (BR-INC-01)', () => {
  beforeAll(() => i18n.changeLanguage('en'));
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: [...TIMERS] });
    jest.mocked(Haptics.notificationAsync).mockClear();
    useAuth.setState({ status: 'restoring', session: null });
    useLocalData.setState({ status: 'closed', userId: null, setupCompleted: false });
  });
  afterEach(() => jest.useRealTimers());

  it('lists the period’s items with their total, from home’s card (BR-DSH-06)', async () => {
    await openList();

    expect(screen.getByText('Planned income')).toBeOnTheScreen();
    expect(screen.getByLabelText('Salary, ¥300,000')).toBeOnTheScreen();
    expect(screen.getByText('Total ¥300,000')).toBeOnTheScreen();
    // Visibly just "Add"; screen readers hear what it adds.
    expect(screen.getByRole('button', { name: 'Add income' })).toHaveTextContent('Add');
  });

  it.each([
    { name: 'its amount', amount: '330000', row: 'Salary, ¥330,000', allowance: '¥11,250' },
    // 0 keeps it in the list for a period it isn't paid in; nothing is left to spend then.
    { name: 'its amount to 0 (BR-INC-04)', amount: '0', row: 'Salary, ¥0', allowance: '¥0' },
  ])(
    'edits $name, and the list and today’s allowance follow',
    async ({ amount, row, allowance }) => {
      await openList();

      await openItem('Salary, ¥300,000');
      expect(screen.getByLabelText('Amount')).toHaveDisplayValue('300,000');
      await fireEvent.changeText(screen.getByLabelText('Amount'), amount);
      await save();

      expect(await screen.findByLabelText(row)).toBeOnTheScreen();
      expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
      await expectAllowance(allowance);
    },
  );

  it('edits an item’s name', async () => {
    await openList();

    await openItem('Salary, ¥300,000');
    await fireEvent.changeText(screen.getByLabelText('Name'), ' Pay ');
    await save();

    expect(await screen.findByLabelText('Pay, ¥300,000')).toBeOnTheScreen();
    expect(stored()).toEqual(['Pay']);
  });

  it('repeats an item weekly from Nov 2 with a note, and the list and home count each payday (BR-INC-07, BR-CALC-11)', async () => {
    await openList();

    await openItem('Salary, ¥300,000');
    await fireEvent.changeText(screen.getByLabelText('Amount'), '50000');
    await fireEvent.changeText(screen.getByLabelText('Note (optional)'), ' After tax ');
    // A picker's options are radio buttons in tests.
    await fireEvent.press(screen.getByText('Weekly'));
    // The first payment starts as today, in the current period: Nov 15, 22, and 29.
    expect(screen.getByText('3 times this period: ¥150,000')).toBeOnTheScreen();
    await fireEvent(screen.getByLabelText('First payment'), 'dateChange', new Date(2026, 10, 2, 9));
    // Nov 2, 9, 16, 23, and 30.
    expect(screen.getByText('5 times this period: ¥250,000')).toBeOnTheScreen();
    await save();

    expect(await screen.findByLabelText('Salary, ¥250,000, Weekly')).toBeOnTheScreen();
    expect(screen.getByText('Total ¥250,000')).toBeOnTheScreen();
    const db = database();
    expect(readPeriodItems(db, readPeriodOn(db, '2026-11-15')!.id)!.incomes).toEqual([
      expect.objectContaining({
        amount: 50_000,
        note: 'After tax',
        repeat: { every: 1, unit: 'week', from: '2026-11-02' },
      }),
    ]);
    // ¥250,000 − ¥100,000 fixed − ¥50,000 target over 16 days.
    await expectAllowance('¥6,250');
    expect(screen.getByLabelText('Planned: ¥250,000 in total')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: /^Salary, ¥250,000/ })).toBeOnTheScreen();
  });

  it('adds an item last in the list, which needs a name and an amount', async () => {
    await openList();

    await fireEvent.press(screen.getByRole('button', { name: 'Add income' }));
    expect(await screen.findByText('New planned income')).toBeOnTheScreen();
    const saveButton = screen.getByRole('button', { name: 'Save' });
    await fireEvent.changeText(screen.getByLabelText('Amount'), '20000');
    expect(saveButton).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Side job');
    expect(saveButton).toBeEnabled();
    await save();

    expect(await screen.findByLabelText('Side job, ¥20,000')).toBeOnTheScreen();
    expect(screen.getByText('Total ¥320,000')).toBeOnTheScreen();
    expect(stored()).toEqual(['Salary', 'Side job']);
  });

  it.each([
    {
      name: 'a new item',
      open: () => fireEvent.press(screen.getByRole('button', { name: 'Add income' })),
      title: 'New planned income',
      nameFocused: true,
      deletable: false,
    },
    {
      name: 'an existing item',
      open: () => fireEvent.press(screen.getByLabelText('Salary, ¥300,000')),
      title: 'Edit planned income',
      nameFocused: false,
      deletable: true,
    },
  ])(
    'lays out $name’s sheet from its icon and name down to its repeat',
    async ({ open, title, nameFocused, deletable }) => {
      await openList();

      await open();
      await screen.findByText(title);

      const fields = screen
        .getAllByLabelText(/^(Icon|Name|Amount|Note \(optional\)|Repeats)$/)
        .map((field) => field.props.accessibilityLabel);
      expect(fields).toEqual(['Icon', 'Name', 'Amount', 'Note (optional)', 'Repeats']);
      // A new item is named first; the amount waits until then.
      expect(screen.getByLabelText('Name')).toHaveProp('autoFocus', nameFocused);
      expect(screen.getByLabelText('Amount')).toHaveProp('autoFocus', false);
      expect(screen.queryByRole('button', { name: 'Delete' }) !== null).toBe(deletable);
    },
  );

  it('shows 💰 for an item without an icon, and saves the one typed, shown in the list but not on home', async () => {
    await openList();

    await openItem('Salary, ¥300,000');
    expect(screen.getByLabelText('Icon')).toHaveDisplayValue('');
    expect(screen.getByPlaceholderText('💰')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));

    await fireEvent.press(screen.getByRole('button', { name: 'Add income' }));
    await screen.findByText('New planned income');
    await fireEvent.changeText(screen.getByLabelText('Icon'), '🏦');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Bonus');
    await fireEvent.changeText(screen.getByLabelText('Amount'), '50000');
    await save();

    expect(await screen.findByLabelText('Bonus, ¥50,000')).toBeOnTheScreen();
    expect(screen.getByText('🏦')).toBeOnTheScreen();
    expect(screen.getByText('💰')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    // Home's card names the items without their icons.
    expect(await screen.findByText('Salary, Bonus')).toBeOnTheScreen();
    expect(screen.queryByText('🏦')).toBeNull();
  });

  it('deletes an item with a few seconds to undo, and Undo puts it back', async () => {
    await openList();

    await openItem('Salary, ¥300,000');
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Planned income deleted')).toBeOnTheScreen();
    expect(screen.getByText('No planned income in this period.')).toBeOnTheScreen();
    expect(screen.getByText('Total ¥0')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));

    expect(await screen.findByLabelText('Salary, ¥300,000')).toBeOnTheScreen();
    expect(stored()).toEqual(['Salary']);
  });

  it('reorders the items by dragging a row by its handle, saved at once (BR-INC-05)', async () => {
    await openList({
      incomes: [
        { name: 'Salary', amount: 300_000, note: null, repeat: null },
        { name: 'Side job', amount: 20_000, note: null, repeat: null },
      ],
    });
    const db = database();
    const [salary] = readPeriodItems(db, readPeriodOn(db, '2026-11-15')!.id)!.incomes;
    expect(screen.getByText('Drag ≡ to change the order.')).toBeOnTheScreen();

    const drag = createGestureController(`reorder-${salary.id}`);
    await act(() => {
      drag.begin();
      drag.activate();
      drag.update({ translationY: 70 });
      drag.end({ translationY: 70 });
    });

    await waitFor(() => expect(stored()).toEqual(['Side job', 'Salary']));
  });

  it('opens from the period’s summary, which shows the new total after an edit (BR-DSH-03)', async () => {
    await SecureStore.setItemAsync('lumei.session', JSON.stringify(storedSessionFor()));
    await finishedSetup();
    mockApi({ ...syncApi, 'GET /me': json(200, testUser) });
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'November 2026' }));
    await fireEvent.press(await screen.findByLabelText('Planned income: ¥300,000'));

    await screen.findByText(/^For Nov 1 – Nov 30\./);
    await openItem('Salary, ¥300,000');
    await fireEvent.changeText(screen.getByLabelText('Amount'), '330000');
    await save();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));

    expect(await screen.findByLabelText('Planned income: ¥330,000')).toBeOnTheScreen();
    expect(screen).toHavePathname(expect.stringMatching(/^\/period\/[^/]+\/summary$/));
  });
});

// A period's fixed expenses: their list, and the sheet that adds, edits, or
// deletes one, with its icon (BR-INC-02 to BR-INC-05, BR-INC-07).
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
 * Opens home with the default setup (¥300,000 income, ¥100,000 House Rent,
 * ¥50,000 target: ¥9,375 a day), then the fixed expenses from their card.
 */
const openList = async (overrides: Partial<SetupChoices> = {}) => {
  await SecureStore.setItemAsync('lumei.session', JSON.stringify(storedSessionFor()));
  await finishedSetup(overrides);
  mockApi({ ...syncApi, 'GET /me': json(200, testUser) });
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(await screen.findByRole('button', { name: /^House Rent, ¥100,000/ }));
  await screen.findByText(/^For Nov 1 – Nov 30\./);
};

/** Opens an item's sheet from the list by its row's label. */
const openItem = async (label: string) => {
  await fireEvent.press(screen.getByLabelText(label));
  await screen.findByText('Edit');
};

/** Saves the sheet, and waits for the list. */
const save = async () => {
  await fireEvent.press(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() =>
    expect(screen).toHavePathname(expect.stringMatching(/^\/period\/[^/]+\/fixed-expenses$/)),
  );
};

/** Closes the list, and checks today's allowance on home. */
const expectAllowance = async (amount: string) => {
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(await screen.findByLabelText(new RegExp(`Daily allowance: ${amount}`))).toBeOnTheScreen();
};

/** Reads the names of the current period's fixed expenses, in order. */
const stored = () => {
  const db = database();
  return readPeriodItems(db, readPeriodOn(db, '2026-11-15')!.id)!.fixedExpenses.map(
    (item) => item.name,
  );
};

describe('Period fixed expenses (BR-INC-02)', () => {
  beforeAll(() => i18n.changeLanguage('en'));
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: [...TIMERS] });
    jest.mocked(Haptics.notificationAsync).mockClear();
    useAuth.setState({ status: 'restoring', session: null });
    useLocalData.setState({ status: 'closed', userId: null, setupCompleted: false });
  });
  afterEach(() => jest.useRealTimers());

  it('lists the period’s items with their total and share of income, from home’s card (BR-DSH-06)', async () => {
    await openList();

    expect(screen.getByText('Fixed expenses')).toBeOnTheScreen();
    expect(
      screen.getByLabelText('Fixed expenses: ¥100,000, 33% of total income'),
    ).toBeOnTheScreen();
    expect(screen.getByLabelText('House Rent, ¥100,000')).toBeOnTheScreen();
    expect(screen.getByText('Total ¥100,000')).toBeOnTheScreen();
  });

  it.each([
    {
      name: 'its amount',
      amount: '80000',
      row: 'House Rent, ¥80,000',
      allowance: '¥10,625',
      share: 'Fixed expenses: ¥80,000, 27% of total income',
    },
    // 0 keeps it in the list for a period it isn't charged in.
    {
      name: 'its amount to 0 (BR-INC-04)',
      amount: '0',
      row: 'House Rent, ¥0',
      allowance: '¥15,625',
      share: 'Fixed expenses: ¥0, 0% of total income',
    },
  ])(
    'edits $name, and the list and today’s allowance follow',
    async ({ amount, row, allowance, share }) => {
      await openList();

      await openItem('House Rent, ¥100,000');
      expect(screen.getByLabelText('Amount')).toHaveDisplayValue('100,000');
      await fireEvent.changeText(screen.getByLabelText('Amount'), amount);
      await save();

      expect(await screen.findByLabelText(row)).toBeOnTheScreen();
      expect(screen.getByLabelText(share)).toBeOnTheScreen();
      expect(Haptics.notificationAsync).toHaveBeenCalledWith('success');
      await expectAllowance(allowance);
    },
  );

  it('edits an item’s name and note', async () => {
    await openList();

    await openItem('House Rent, ¥100,000');
    await fireEvent.changeText(screen.getByLabelText('Name'), ' Rent ');
    await fireEvent.changeText(screen.getByLabelText('Note'), 'Originally ¥130,000');
    await save();

    expect(await screen.findByLabelText('Rent, ¥100,000')).toBeOnTheScreen();
    await openItem('Rent, ¥100,000');
    expect(screen.getByLabelText('Note')).toHaveDisplayValue('Originally ¥130,000');
  });

  it('adds an item last in the list, which needs a name and an amount', async () => {
    await openList();

    await fireEvent.press(screen.getByRole('button', { name: 'Add a fixed expense' }));
    expect(await screen.findByText('New fixed expense')).toBeOnTheScreen();
    const saveButton = screen.getByRole('button', { name: 'Save' });
    await fireEvent.changeText(screen.getByLabelText('Amount'), '1500');
    expect(saveButton).toBeDisabled();
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Netflix');
    expect(saveButton).toBeEnabled();
    await save();

    expect(await screen.findByLabelText('Netflix, ¥1,500')).toBeOnTheScreen();
    expect(screen.getByText('Total ¥101,500')).toBeOnTheScreen();
    expect(stored()).toEqual(['House Rent', 'Netflix']);
  });

  it.each([
    {
      name: 'a new item',
      open: () => fireEvent.press(screen.getByRole('button', { name: 'Add a fixed expense' })),
      title: 'New fixed expense',
      amountFocused: true,
    },
    {
      name: 'an existing item',
      open: () => fireEvent.press(screen.getByLabelText('House Rent, ¥100,000')),
      title: 'Edit',
      amountFocused: false,
    },
  ])(
    'lays out $name’s sheet from the amount down to the repeat',
    async ({ open, title, amountFocused }) => {
      await openList();

      await open();
      await screen.findByText(title);

      const fields = screen
        .getAllByLabelText(/^(Icon|Name|Amount|Note|Repeats)$/)
        .map((field) => field.props.accessibilityLabel);
      expect(fields).toEqual(['Amount', 'Icon', 'Name', 'Note', 'Repeats']);
      // A new item starts with its amount, as a new expense does.
      expect(screen.getByLabelText('Amount')).toHaveProp('autoFocus', amountFocused);
      expect(screen.getByLabelText('Name').props.autoFocus).toBeFalsy();
    },
  );

  it('shows 💰 for an item without an icon, and saves the one typed, shown in the list but not on home', async () => {
    await openList();

    await openItem('House Rent, ¥100,000');
    expect(screen.getByLabelText('Icon')).toHaveDisplayValue('');
    expect(screen.getByPlaceholderText('💰')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));

    await fireEvent.press(screen.getByRole('button', { name: 'Add a fixed expense' }));
    await screen.findByText('New fixed expense');
    expect(screen.getByLabelText('Icon')).toHaveDisplayValue('');
    expect(screen.getByPlaceholderText('💰')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Icon'), '🏠');
    expect(screen.getByLabelText('Icon')).toHaveDisplayValue('🏠');
    await fireEvent.changeText(screen.getByLabelText('Name'), 'Netflix');
    await fireEvent.changeText(screen.getByLabelText('Amount'), '1500');
    await save();

    expect(await screen.findByLabelText('Netflix, ¥1,500')).toBeOnTheScreen();
    expect(screen.getByText('🏠')).toBeOnTheScreen();
    expect(screen.getByText('💰')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
    // Home's card names the items without their icons.
    expect(await screen.findByText('House Rent, Netflix')).toBeOnTheScreen();
  });

  it('brings 💰 back when the icon is cleared', async () => {
    await openList();
    await openItem('House Rent, ¥100,000');
    await fireEvent.changeText(screen.getByLabelText('Icon'), '🏠');
    await save();
    await openItem('House Rent, ¥100,000');
    expect(screen.getByLabelText('Icon')).toHaveDisplayValue('🏠');

    await fireEvent.changeText(screen.getByLabelText('Icon'), '');
    await save();

    expect(await screen.findByText('💰')).toBeOnTheScreen();
    expect(screen.queryByText('🏠')).toBeNull();
  });

  it('deletes an item with a few seconds to undo, and Undo puts it back', async () => {
    await openList();

    await openItem('House Rent, ¥100,000');
    await fireEvent.press(screen.getByRole('button', { name: 'Delete' }));

    expect(await screen.findByText('Fixed expense deleted')).toBeOnTheScreen();
    expect(screen.getByText('No fixed expenses in this period.')).toBeOnTheScreen();
    expect(screen.getByText('Total ¥0')).toBeOnTheScreen();
    await fireEvent.press(screen.getByRole('button', { name: 'Undo' }));

    expect(await screen.findByLabelText('House Rent, ¥100,000')).toBeOnTheScreen();
    expect(stored()).toEqual(['House Rent']);
  });

  it.each([
    {
      name: 'weekly',
      every: '1',
      // Nov 2, 9, 16, 23, and 30.
      hint: '5 times this period: ¥50,000',
      row: 'House Rent, ¥50,000, Weekly',
      allowance: '¥12,500',
    },
    {
      name: 'every 2 weeks',
      every: '2',
      // Nov 2, 16, and 30.
      hint: '3 times this period: ¥30,000',
      row: 'House Rent, ¥30,000, Every 2 weeks',
      allowance: '¥13,750',
    },
  ])(
    'repeats an item $name from Nov 2, at its amount for the period (BR-INC-07, BR-CALC-11)',
    async ({ every, hint, row, allowance }) => {
      await openList();

      await openItem('House Rent, ¥100,000');
      await fireEvent.changeText(screen.getByLabelText('Amount'), '10000');
      // A picker's options are radio buttons in tests.
      await fireEvent.press(screen.getByText('Weekly'));
      // The first charge starts as today, in the current period: Nov 15, 22, and 29.
      expect(screen.getByText('3 times this period: ¥30,000')).toBeOnTheScreen();
      await fireEvent.changeText(screen.getByLabelText('Repeat interval'), every);
      await fireEvent(
        screen.getByLabelText('First charge'),
        'dateChange',
        new Date(2026, 10, 2, 9),
      );
      expect(screen.getByText(hint)).toBeOnTheScreen();
      await save();

      expect(await screen.findByLabelText(row)).toBeOnTheScreen();
      await expectAllowance(allowance);
    },
  );

  it.each([
    { name: 'an N of 0', every: '0', messages: 1 },
    // Nothing to correct yet while the field is empty.
    { name: 'no N', every: '', messages: 0 },
  ])('won’t save a repeat with $name', async ({ every, messages }) => {
    await openList();

    await openItem('House Rent, ¥100,000');
    await fireEvent.press(screen.getByText('Monthly'));
    await fireEvent.changeText(screen.getByLabelText('Repeat interval'), every);

    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    expect(screen.queryAllByText('Enter a whole number from 1 to 99.')).toHaveLength(messages);
  });

  it('reorders the items by dragging a row by its handle, saved at once (BR-INC-05)', async () => {
    await openList({
      fixedExpenses: [
        { name: 'House Rent', amount: 100_000, note: null, repeat: null },
        { name: 'Netflix', amount: 1_500, note: null, repeat: null },
      ],
    });
    const db = database();
    const [rent] = readPeriodItems(db, readPeriodOn(db, '2026-11-15')!.id)!.fixedExpenses;
    expect(screen.getByText('Drag ≡ to change the order.')).toBeOnTheScreen();

    const drag = createGestureController(`reorder-${rent.id}`);
    await act(() => {
      drag.begin();
      drag.activate();
      drag.update({ translationY: 70 });
      drag.end({ translationY: 70 });
    });

    await waitFor(() => expect(stored()).toEqual(['Netflix', 'House Rent']));
  });

  it('opens from the period’s summary, which shows the new total after an edit', async () => {
    await SecureStore.setItemAsync('lumei.session', JSON.stringify(storedSessionFor()));
    await finishedSetup();
    mockApi({ ...syncApi, 'GET /me': json(200, testUser) });
    await renderRouter(routes, { initialUrl: '/' });
    await fireEvent.press(await screen.findByRole('button', { name: 'November 2026' }));
    await fireEvent.press(await screen.findByLabelText('Fixed expenses: ¥100,000'));

    await screen.findByText(/^For Nov 1 – Nov 30\./);
    await openItem('House Rent, ¥100,000');
    await fireEvent.changeText(screen.getByLabelText('Amount'), '90000');
    await save();
    await fireEvent.press(screen.getByRole('button', { name: 'Close' }));

    expect(await screen.findByLabelText('Fixed expenses: ¥90,000')).toBeOnTheScreen();
    expect(screen).toHavePathname(expect.stringMatching(/^\/period\/[^/]+\/summary$/));
  });
});

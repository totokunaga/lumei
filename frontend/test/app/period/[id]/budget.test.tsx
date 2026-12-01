// The editors of a period's income, fixed expenses, and saving target,
// opened from the period's summary sheet (BR-INC-01 to BR-INC-05, BR-TGT-01
// to BR-TGT-03).
import { fireEvent, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { renderRouter } from 'expo-router/testing-library';

import { useAuth } from '@/auth/store';
import { database } from '@/db/client';
import { readPeriodItems, readPeriodOn } from '@/db/records';
import { useLocalData } from '@/db/store';
import i18n from '@/i18n';

import { finishedSetup } from '../../../helpers/account';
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
 * Opens home with the default setup (¥300,000 income, ¥100,000 fixed,
 * ¥50,000 target: ¥9,375 a day) and opens the summary from the title.
 */
const openSummary = async () => {
  await SecureStore.setItemAsync('lumei.session', JSON.stringify(storedSessionFor()));
  await finishedSetup();
  mockApi({ ...syncApi, 'GET /me': json(200, testUser) });
  await renderRouter(routes, { initialUrl: '/' });
  await fireEvent.press(await screen.findByRole('button', { name: 'November 2026' }));
  await screen.findByLabelText('Planned income: ¥300,000');
};

/** Closes the summary, and checks today's allowance on home. */
const expectAllowance = async (amount: string) => {
  await fireEvent.press(screen.getByRole('button', { name: 'Close' }));
  expect(await screen.findByLabelText(new RegExp(`Daily allowance: ${amount}`))).toBeOnTheScreen();
};

describe('Period budget editors (BR-INC-01, BR-TGT-01)', () => {
  beforeAll(() => i18n.changeLanguage('en'));
  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: [...TIMERS] });
    useAuth.setState({ status: 'restoring', session: null });
    useLocalData.setState({ status: 'closed', userId: null, setupCompleted: false });
  });
  afterEach(() => jest.useRealTimers());

  it.each([
    {
      name: 'income, and today’s allowance follows',
      row: 'Planned income: ¥300,000',
      title: 'Planned income',
      amount: '330000',
      after: 'Planned income: ¥330,000',
      allowance: '¥11,250',
    },
    {
      name: 'fixed expenses, with 0 allowed (BR-INC-04)',
      row: 'Fixed expenses: ¥100,000',
      title: 'Fixed expenses',
      amount: '0',
      after: 'Fixed expenses: ¥0',
      allowance: '¥15,625',
    },
  ])('edits the period’s $name', async ({ row, title, amount, after, allowance }) => {
    await openSummary();

    await fireEvent.press(screen.getByLabelText(row));
    expect(await screen.findByText(title)).toBeOnTheScreen();
    expect(screen.getByText(/^For Nov 1 – Nov 30\./)).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Amount'), amount);
    await fireEvent.press(screen.getByText('Save'));

    expect(await screen.findByLabelText(after)).toBeOnTheScreen();
    // Saving returns to the summary (BR-DSH-03).
    expect(screen).toHavePathname(expect.stringMatching(/^\/period\/[^/]+\/summary$/));
    await expectAllowance(allowance);
  });

  it('repeats a fixed expense every 2 weeks from Nov 3, counting each charge (BR-INC-07, BR-CALC-11)', async () => {
    await openSummary();
    await fireEvent.press(screen.getByLabelText('Fixed expenses: ¥100,000'));
    expect(await screen.findByText('Fixed expenses')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Amount'), '10000');
    // A picker's options are radio buttons in tests.
    await fireEvent.press(screen.getByText('Weekly'));
    // The first charge starts as today, in the current period: Nov 15, 22, and 29.
    expect(screen.getByText('3 times this period: ¥30,000')).toBeOnTheScreen();
    await fireEvent.changeText(screen.getByLabelText('Repeat interval'), '2');
    await fireEvent(screen.getByLabelText('First charge'), 'dateChange', new Date(2026, 10, 3, 9));

    // Nov 3 and Nov 17.
    expect(screen.getByText('2 times this period: ¥20,000')).toBeOnTheScreen();
    expect(screen.getByText('Total ¥20,000')).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Save'));

    expect(await screen.findByLabelText('Fixed expenses: ¥20,000')).toBeOnTheScreen();
    // ¥300,000 − ¥20,000 − ¥50,000 target, over the 16 days left.
    await expectAllowance('¥14,375');
    expect(screen.getByLabelText('Fixed expenses: ¥20,000 in total')).toBeOnTheScreen();
    expect(screen.getByRole('button', { name: 'House Rent, ¥20,000' })).toBeOnTheScreen();
  });

  it.each([
    { name: 'an N of 0', every: '0' },
    { name: 'no N', every: '' },
  ])('rejects a repeat with $name', async ({ every }) => {
    await openSummary();
    await fireEvent.press(screen.getByLabelText('Fixed expenses: ¥100,000'));
    await fireEvent.press(await screen.findByText('Monthly'));
    await fireEvent.changeText(screen.getByLabelText('Repeat interval'), every);
    await fireEvent.press(screen.getByText('Save'));

    expect(await screen.findByText('Enter a whole number from 1 to 99.')).toBeOnTheScreen();
    expect(screen).toHavePathname(expect.stringMatching(/\/fixed-expenses$/));
  });

  it('reorders the items, and saves them in the new order (BR-INC-05)', async () => {
    await openSummary();
    await fireEvent.press(screen.getByLabelText('Planned income: ¥300,000'));
    expect(await screen.findByText('Planned income')).toBeOnTheScreen();
    // One item has nothing to reorder.
    expect(screen.queryByRole('button', { name: 'Reorder' })).toBeNull();

    await fireEvent.press(screen.getByRole('button', { name: 'Add income' }));
    await fireEvent.changeText(screen.getAllByLabelText('Name')[1], 'Bonus');
    await fireEvent.changeText(screen.getAllByLabelText('Amount')[1], '20000');
    await fireEvent.press(screen.getByRole('button', { name: 'Reorder' }));
    expect(screen.getByText('Drag ≡ to change the order.')).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: 'Add income' })).toBeNull();
    await fireEvent(screen.getByLabelText('Bonus'), 'accessibilityAction', {
      nativeEvent: { actionName: 'moveUp' },
    });
    await fireEvent.press(screen.getByRole('button', { name: 'Done' }));
    // The cards are back, in the new order.
    expect(screen.getAllByLabelText('Name').map((field) => field.props.value)).toEqual([
      'Bonus',
      'Salary',
    ]);
    await fireEvent.press(screen.getByText('Save'));

    expect(await screen.findByLabelText('Planned income: ¥320,000')).toBeOnTheScreen();
    const db = database();
    const items = readPeriodItems(db, readPeriodOn(db, '2026-11-15')!.id);
    expect(items?.incomes.map((item) => item.name)).toEqual(['Bonus', 'Salary']);
  });

  it('sets the saving target, and today’s allowance updates at once (BR-TGT-02)', async () => {
    await openSummary();

    await fireEvent.press(screen.getByLabelText('Saving target: ¥50,000'));
    const field = await screen.findByLabelText('Saving target');
    await fireEvent.changeText(field, '');
    // With no target, all ¥200,000 can be spent.
    expect(screen.getByText('You can spend ¥200,000 this period.')).toBeOnTheScreen();
    await fireEvent.changeText(field, '90000');
    await fireEvent.press(screen.getByText('Save'));

    expect(await screen.findByLabelText('Saving target: ¥90,000')).toBeOnTheScreen();
    await expectAllowance('¥6,875');
  });

  it('warns about a target no spending could meet, but saves it (BR-TGT-03)', async () => {
    await openSummary();

    await fireEvent.press(screen.getByLabelText('Saving target: ¥50,000'));
    await fireEvent.changeText(await screen.findByLabelText('Saving target'), '250000');

    expect(await screen.findByRole('alert')).toHaveTextContent(/more than your income minus/);
    await fireEvent.press(screen.getByText('Save'));
    expect(await screen.findByLabelText('Saving target: ¥250,000')).toBeOnTheScreen();
  });

  it('opens the fixed expenses editor from the home screen’s expense list (BR-DSH-06)', async () => {
    await SecureStore.setItemAsync('lumei.session', JSON.stringify(storedSessionFor()));
    await finishedSetup();
    mockApi({ ...syncApi, 'GET /me': json(200, testUser) });
    await renderRouter(routes, { initialUrl: '/' });

    await fireEvent.press(await screen.findByRole('button', { name: 'House Rent, ¥100,000' }));

    expect(await screen.findByText(/^For Nov 1 – Nov 30\./)).toBeOnTheScreen();
    expect(screen).toHavePathname(expect.stringMatching(/\/fixed-expenses$/));
  });

  it('closes without saving', async () => {
    await openSummary();

    await fireEvent.press(screen.getByLabelText('Planned income: ¥300,000'));
    await fireEvent.changeText(await screen.findByLabelText('Amount'), '1');
    await fireEvent.press(screen.getByLabelText('Close'));

    expect(await screen.findByLabelText('Planned income: ¥300,000')).toBeOnTheScreen();
  });
});

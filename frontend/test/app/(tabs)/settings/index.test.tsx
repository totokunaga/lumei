import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { renderRouter } from 'expo-router/testing-library';

import { useAuth } from '@/auth/store';
import { closeUserDatabase, type Database, database, openUserDatabase } from '@/db/client';
import { readCategories, readSettings, setCategoryArchived, updateCategory } from '@/db/records';
import { useLocalData } from '@/db/store';
import i18n from '@/i18n';

import { finishedSetup } from '../../../helpers/account';
import {
  applyPush,
  json,
  mockApi,
  offline,
  requestsSent,
  storedSessionFor,
  syncApi,
  testUser,
} from '../../../helpers/api';
import { categorySets } from '../../../helpers/category-sets';
import { routes } from '../../../helpers/routes';

/** Answers a push by rejecting the period and applying every other row. */
const rejectPeriod = (init: RequestInit | undefined, url: URL) => {
  const { rows } = JSON.parse(String(init?.body)) as { rows: { table: string; id: string }[] };
  if (!rows.some((row) => row.table === 'periods')) {
    return applyPush(init, url);
  }
  return json(200, {
    results: rows.map((row) =>
      row.table === 'periods'
        ? { table: row.table, id: row.id, outcome: 'rejected', code: 'invalid_row' }
        : { table: row.table, id: row.id, outcome: 'applied' },
    ),
  })();
};

describe('SettingsScreen (BR-OFF-04)', () => {
  beforeAll(() => i18n.changeLanguage('en'));
  beforeEach(() => {
    useAuth.setState({ status: 'restoring', session: null });
    useLocalData.setState({ status: 'closed', userId: null, setupCompleted: false });
  });

  it.each([
    {
      name: 'that every change synced',
      routes: syncApi,
      expected: ['All changes synced'],
    },
    {
      name: 'how many changes haven’t synced while offline',
      routes: { 'POST /sync/push': offline, 'GET /sync/pull': offline },
      // Setup saved settings, 2 categories, the period, an income, a fixed expense, and the target.
      expected: ['7 changes not synced yet'],
    },
    {
      name: 'how many changes couldn’t sync',
      routes: { ...syncApi, 'POST /sync/push': rejectPeriod },
      expected: ['1 change not synced yet', "1 change couldn't sync."],
    },
  ])('says $name', async ({ routes: sync, expected }) => {
    await SecureStore.setItemAsync('lumei.session', JSON.stringify(storedSessionFor()));
    await finishedSetup();
    mockApi({ ...sync, 'GET /me': json(200, testUser) });
    await renderRouter(routes, { initialUrl: '/settings' });

    for (const text of expected) {
      expect(await screen.findByText(text)).toBeOnTheScreen();
    }
  });
});

describe('SettingsScreen (BR-SET-05)', () => {
  beforeAll(() => i18n.changeLanguage('en'));
  beforeEach(() => {
    useAuth.setState({ status: 'restoring', session: null });
    useLocalData.setState({ status: 'closed', userId: null, setupCompleted: false });
  });

  it('changes how big purchases are spread on the charts', async () => {
    await SecureStore.setItemAsync('lumei.session', JSON.stringify(storedSessionFor()));
    await finishedSetup();
    mockApi({ ...syncApi, 'GET /me': json(200, testUser) });
    await renderRouter(routes, { initialUrl: '/settings' });
    expect(
      await screen.findByText(/each big purchase is spread over the days from its date/),
    ).toBeOnTheScreen();

    await fireEvent.press(screen.getByText('Spread over whole period'));

    expect(await screen.findByText(/each big purchase is spread over every day/)).toBeOnTheScreen();
    expect(readSettings(database())?.bigPurchaseSpread).toBe('wholePeriod');
  });
});

describe('SettingsScreen (BR-CAT-06)', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    useAuth.setState({ status: 'restoring', session: null });
    useLocalData.setState({ status: 'closed', userId: null, setupCompleted: false });
  });
  afterAll(() => i18n.changeLanguage('en'));

  it.each([
    {
      name: 'renames the untouched default categories into the new language',
      categorySets: json(200, { sets: categorySets }),
      prepare: undefined,
      expected: ['外食', 'コンビニ'],
    },
    {
      name: 'keeps a default the user renamed, and renames an archived one',
      categorySets: json(200, { sets: categorySets }),
      prepare: (db: Database) => {
        const [eatOut, konbini] = readCategories(db);
        updateCategory(db, konbini.id, { name: 'Snacks', emoji: '🏪' }, Date.now());
        setCategoryArchived(db, eatOut.id, true, Date.now());
      },
      expected: ['外食', 'Snacks'],
    },
    {
      name: 'keeps the names while offline, and still changes the language',
      categorySets: offline,
      prepare: undefined,
      expected: ['Eat Out', 'Konbini'],
    },
  ])('$name', async ({ categorySets: answer, prepare, expected }) => {
    await SecureStore.setItemAsync('lumei.session', JSON.stringify(storedSessionFor()));
    await finishedSetup();
    if (prepare) {
      prepare(await openUserDatabase(testUser.id));
      closeUserDatabase();
    }
    const fetch = mockApi({
      ...syncApi,
      'GET /me': json(200, testUser),
      'GET /category-sets': answer,
    });
    await renderRouter(routes, { initialUrl: '/settings' });

    await fireEvent.press(await screen.findByText('日本語'));
    await waitFor(() => expect(requestsSent(fetch)).toContain('GET /category-sets'));
    await fireEvent.press(await screen.findByLabelText(/^カテゴリ, /));

    for (const text of expected) {
      expect(await screen.findByText(text)).toBeOnTheScreen();
    }
  });
});

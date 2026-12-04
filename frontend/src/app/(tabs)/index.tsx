import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { type ReactNode, useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { deleteExpenseWithUndo, deleteIncomeWithUndo } from '@/components/delete-expense';
import { DayHeading } from '@/components/day-heading';
import { FloatingStatusBar, useFloatingBar } from '@/components/floating-status-bar';
import { useHeldStatus } from '@/components/held-status';
import { HomeHeader } from '@/components/home-header';
import { ListSwitchProvider, SwitchingRow, useListSwitch } from '@/components/list-switch';
import { useReduceMotion } from '@/components/motion';
import { PlannedItems } from '@/components/planned-items';
import { QUICK_ADD_SIZE, QuickAddButton } from '@/components/quick-add-button';
import { RecordRow } from '@/components/record-row';
import type { CurrentNumbers } from '@/components/status-cards';
import { useDataVersion } from '@/db/changes';
import { database } from '@/db/client';
import {
  type ListedExpense,
  type ListedIncome,
  readAccount,
  readNeighbourPeriods,
  readPeriodView,
} from '@/db/records';
import { useToday } from '@/db/use-today';
import {
  periodResult,
  periodSummary,
  progressChart,
  todayStatus,
  weekStatus,
} from '@/domain/calculations';
import type { IsoDate } from '@/domain/date';
import { formatDayHeading, todayUse } from '@/domain/expense';
import { type HomeList, type HomeListItem, homeListItems, homeListKey } from '@/domain/home-list';
import { asOfDay, inPeriod, type Period } from '@/domain/period';
import { periodAmount } from '@/domain/repeat';
import {
  ALL_EXPENSES,
  type ChosenFilter,
  type ExpenseFilter,
  filterExpenses,
  reconcileFilter,
  spendingByCategory,
} from '@/domain/spending';
import { floatingButtonBottom, TAB_BAR_CLEARANCE } from '@/lib/layout';
import { useScrollRoom } from '@/lib/scroll-room';
import { useMoney } from '@/lib/use-money';

/** Home's lists under the cards, in the toggle's order (BR-DSH-06). */
const LISTS = ['expenses', 'income'] as const;

/** How far below the safe area the list's header starts, in points. */
const HEADER_TOP = 16;

/**
 * Renders the home screen, the Home tab. Its title names the period shown
 * (BR-PER-06) and opens the period's summary (BR-DSH-03), with arrows to the
 * previous and next periods where there are any (BR-HIS-01). For the current
 * period: today's numbers (BR-DSH-01, BR-DSH-02), with this week's and the
 * period's a swipe to the left (BR-DSH-07), and the button that records an
 * expense (BR-EXP-09); once those cards scroll away, the one in view floats
 * as a thin bar at the top (BR-DSH-08). For a past period: its result (BR-HIS-02) as it stood
 * at its end. Under
 * either, the chart (BR-CHT-01) and, swiped to beside it, the period's
 * spending by category (BR-HIS-04), its last 5 days opening to their numbers and
 * expenses (BR-CHT-04), and its fixed expenses, then its expenses
 * by day, newest first, each day with its total (BR-DSH-06), filtered by
 * categories or to the big purchases (BR-EXP-10); tapping a category’s
 * spending filters to it. The filter resets on another period. Every number is worked out on the device from the
 * account's records (BR-OFF-02), and updates as soon as a record changes
 * (BR-DSH-04, BR-NFR-04) and at local midnight (BR-DSH-05). Back from
 * recording an expense, it scrolls up to today's card, which then counts and
 * fills to take the expense in.
 */
export default function HomeScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const room = useScrollRoom(insets.top + HEADER_TOP);
  const today = useToday();
  const version = useDataVersion();
  // A day of the period shown; null for the current one, which follows today.
  const [shownDay, setShownDay] = useState<IsoDate | null>(null);
  // Which list shows under the card; expenses first (BR-DSH-06).
  const [list, setList] = useState<HomeList>('expenses');
  // The rows slide in from the side of the list chosen, as the toggle orders them.
  const listSwitch = useListSwitch(list, LISTS);
  // The expense list's filter (BR-EXP-10), for the period it was chosen in.
  const [chosenFilter, setChosenFilter] = useState<ChosenFilter>({
    periodId: null,
    filter: ALL_EXPENSES,
  });
  const day = shownDay ?? today;
  // The status card in view, which the floating bar shows (BR-DSH-08).
  const [card, setCard] = useState(0);
  const bar = useFloatingBar(HEADER_TOP);

  const data = useMemo(() => {
    const db = database();
    const account = readAccount(db);
    const view = readPeriodView(db, day);
    const period = view?.period ?? null;
    const records = view?.records ?? null;
    const current = period !== null && inPeriod(period, today);
    const expenses = view?.expenses ?? [];
    return {
      currency: account.currency,
      period,
      current,
      neighbours: period ? readNeighbourPeriods(db, period) : { previous: null, next: null },
      records,
      expenses,
      spending: spendingByCategory(expenses),
      extraIncome: view?.extraIncome ?? [],
      // Each at its amount for the period, as often as it is paid or charged in it (BR-INC-07, BR-CALC-11).
      incomes: view
        ? view.incomes.map((item) => ({ ...item, amount: periodAmount(view.period, item) }))
        : [],
      fixedExpenses: view
        ? view.fixedExpenses.map((item) => ({ ...item, amount: periodAmount(view.period, item) }))
        : [],
      status: records && current ? todayStatus(records, today) : null,
      week: records && current ? weekStatus(records, today) : null,
      // A past period's totals and chart as they stood at its end (BR-HIS-01).
      summary: records && periodSummary(records, asOfDay(records.period, today)),
      result: records && !current ? periodResult(records) : null,
      chart:
        records &&
        progressChart(records, asOfDay(records.period, today), account.bigPurchaseSpread),
    };
    // `version` changes with every write, so the records are read again then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, today, version]);

  const reduceMotion = useReduceMotion();
  const listRef = useRef<FlashListRef<ListItem>>(null);
  /** Scrolls back up to the status cards, e.g. from the floating bar (BR-DSH-08). */
  const scrollToCards = () =>
    listRef.current?.scrollToOffset({ offset: 0, animated: !reduceMotion });
  // Today's numbers as they stood when home was left, until it is back in
  // front. Back from recording an expense, home first scrolls up to today's card.
  const shownStatus = useHeldStatus(data.status, () => {
    scrollToCards();
    setCard(0);
  });
  // The current period's numbers, today's as shown; null for a past period.
  const numbers: CurrentNumbers | null =
    data.status && data.week && data.summary && data.records
      ? {
          status: shownStatus ?? data.status,
          week: data.week,
          summary: data.summary,
          period: data.records.period,
        }
      : null;

  // Another period, or a category whose expenses are all gone, shows every expense again.
  const filter = useMemo(
    () => reconcileFilter(chosenFilter, data.period?.id ?? null, data.spending, data.expenses),
    [chosenFilter, data],
  );
  /** Filters the expense list, and shows it (BR-EXP-10). */
  const applyFilter = (next: ExpenseFilter) => {
    // Keep the chips where they are, however many rows the filter leaves.
    room.hold();
    setChosenFilter({ periodId: data.period?.id ?? null, filter: next });
    setList('expenses');
  };
  const shownExpenses = useMemo(
    () => filterExpenses(data.expenses, filter),
    [data.expenses, filter],
  );

  /** Shows a period, or the current one, which then follows today again. */
  const show = (period: Period) => {
    setShownDay(inPeriod(period, today) ? null : period.start);
    // Another period starts on today's card again.
    setCard(0);
  };
  const money = useMoney(data.currency);
  // The planned items, then each day's heading and its records (BR-DSH-06).
  const items = useMemo(
    (): ListItem[] =>
      homeListItems({
        list,
        expenses: shownExpenses,
        filtered: filter.kind !== 'all',
        extraIncome: data.extraIncome,
      }),
    [list, shownExpenses, filter.kind, data.extraIncome],
  );
  const openExpense = useCallback((id: string) => router.push(`/expense/${id}`), [router]);
  const removeExpense = useCallback(
    (id: string) => void deleteExpenseWithUndo(id, t('undo.expenseDeleted')),
    [t],
  );
  const openIncome = useCallback((id: string) => router.push(`/income/${id}`), [router]);
  const periodId = data.period?.id;
  /** Opens the editor of the period's planned income or fixed expenses (BR-INC-01). */
  const openItems = useCallback(
    (of: 'income' | 'fixed-expenses') => periodId && router.push(`/period/${periodId}/${of}`),
    [periodId, router],
  );
  /** Opens a day of the chart: its numbers and its expenses (BR-CHT-04). */
  const openDay = useCallback((date: IsoDate) => router.push(`/day/${date}`), [router]);
  const removeIncome = useCallback(
    (id: string) => void deleteIncomeWithUndo(id, t('undo.incomeDeleted')),
    [t],
  );

  /**
   * Renders one row of the list under the cards. It keeps its identity while
   * the rows' data does, so the list doesn't render its rows again for a
   * change elsewhere on the screen.
   */
  const { incomes, fixedExpenses, current } = data;
  const renderRow = useCallback(
    (item: ListItem): ReactNode => {
      switch (item.kind) {
        case 'day':
          return (
            <DayHeading
              label={formatDayHeading(item.date, today, t, i18n.language)}
              total={
                item.income ? t('home.plus', { amount: money(item.total) }) : money(item.total)
              }
            />
          );
        case 'expense':
          return (
            <RecordRow
              kind="expense"
              record={item.expense}
              today={today}
              money={money}
              onPress={openExpense}
              onDelete={removeExpense}
              first={item.first}
              last={item.last}
            />
          );
        case 'income':
          return (
            <RecordRow
              kind="income"
              record={item.income}
              today={today}
              money={money}
              onPress={openIncome}
              onDelete={removeIncome}
              first={item.first}
              last={item.last}
            />
          );
        case 'planned':
          return item.of === 'income' ? (
            <PlannedItems
              title={t('home.planned')}
              addLabel={t('home.addPlannedIncome')}
              items={incomes}
              money={money}
              onPress={() => openItems('income')}
            />
          ) : (
            <PlannedItems
              title={t('home.fixedExpenses')}
              addLabel={t('home.addFixedExpenses')}
              items={fixedExpenses}
              money={money}
              onPress={() => openItems('fixed-expenses')}
            />
          );
        case 'nothing':
          return (
            <Text className="px-1 pt-7 text-base text-gray-500 dark:text-gray-400">
              {list === 'income'
                ? t('home.noExtraIncome')
                : current
                  ? t('home.noExpenses')
                  : t('home.noExpensesInPeriod')}
            </Text>
          );
      }
    },
    [
      today,
      t,
      i18n.language,
      money,
      openExpense,
      removeExpense,
      openIncome,
      removeIncome,
      openItems,
      incomes,
      fixedExpenses,
      current,
      list,
    ],
  );
  const renderItem = useCallback(
    ({ item }: { item: ListItem }) => <SwitchingRow>{renderRow(item)}</SwitchingRow>,
    [renderRow],
  );

  return (
    <View className="flex-1 bg-white dark:bg-black">
      {/* One list for the whole screen, so the cards scroll away with the expenses (BR-DSH-06). */}
      <ListSwitchProvider value={listSwitch}>
        <FlashList
          ref={listRef}
          testID="home-list"
          data={items}
          keyExtractor={homeListKey}
          getItemType={(item) => item.kind}
          renderItem={renderItem}
          ListHeaderComponent={
            <HomeHeader
              onLayout={room.onHeaderLayout}
              period={data.period}
              neighbours={data.neighbours}
              onShow={show}
              numbers={numbers}
              card={card}
              onCardChange={setCard}
              floating={bar.floating}
              onCardsLayout={bar.onCardsLayout}
              summary={data.summary}
              chart={data.chart}
              result={data.result}
              spending={data.spending}
              ended={!data.current}
              onOpenDay={openDay}
              money={money}
              list={list}
              onListChange={(next) => {
                // Keep the toggle where it is, however long the other list is.
                room.hold();
                setList(next);
              }}
              expenses={data.expenses}
              filter={filter}
              onFilter={applyFilter}
            />
          }
          ListFooterComponent={<View style={{ height: room.spacer }} />}
          // Rows a filter adds or removes don't scroll the list: the header and chips stay still.
          maintainVisibleContentPosition={{ disabled: true }}
          onLayout={room.onLayout}
          // The floating bar shows once the cards' bottom passes under it (BR-DSH-08).
          onScroll={bar.onScroll}
          scrollEventThrottle={16}
          onContentSizeChange={room.onContentSizeChange}
          // Only a filtered expense list can be empty; the others always start with their planned items.
          ListEmptyComponent={
            data.records ? (
              <Text className="px-1 py-3 text-base text-gray-500 dark:text-gray-400">
                {t('spending.noMatch')}
              </Text>
            ) : null
          }
          contentContainerStyle={{
            paddingTop: insets.top + HEADER_TOP,
            paddingBottom: insets.bottom + TAB_BAR_CLEARANCE + 88,
            paddingHorizontal: 24,
          }}
        />
      </ListSwitchProvider>

      {/* The card in view, as a thin bar that floats at the top once the cards have scrolled away (BR-DSH-08). */}
      {bar.floating && numbers && (
        <FloatingStatusBar
          numbers={numbers}
          money={money}
          card={card}
          onCardChange={setCard}
          onPress={scrollToCards}
        />
      )}

      {/* Records are added to today, so only the current period offers it; it adds what the list shows. */}
      {data.records && data.current && (
        <View
          pointerEvents="box-none"
          style={{ bottom: floatingButtonBottom(insets.bottom, QUICK_ADD_SIZE) }}
          className="absolute right-6"
        >
          <QuickAddButton
            use={data.status ? todayUse(data.status) : 'low'}
            label={list === 'income' ? t('home.addIncome') : t('home.addExpense')}
            onPress={() => router.push(list === 'income' ? '/income/new' : '/expense/new')}
          />
        </View>
      )}
    </View>
  );
}

/** An entry of the home screen's list: a day's heading, one of its records, or the planned items. */
type ListItem = HomeListItem<ListedExpense, ListedIncome>;

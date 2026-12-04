import { FlashList, type FlashListRef } from '@shopify/flash-list';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Animated, { FadeInDown, FadeOutUp } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CardPager } from '@/components/card-pager';
import { CategorySpending } from '@/components/category-spending';
import { deleteExpenseWithUndo, deleteIncomeWithUndo } from '@/components/delete-expense';
import { ExpenseFilters } from '@/components/expense-filters';
import { ExpenseRow } from '@/components/expense-row';
import { FloatingToggle } from '@/components/floating-toggle';
import { IncomeRow } from '@/components/income-row';
import { ListSwitchProvider, SwitchingRow, useListSwitch } from '@/components/list-switch';
import { EASE_OUT, useReduceMotion } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { ProgressChart } from '@/components/progress-chart';
import { QUICK_ADD_SIZE, QuickAddButton } from '@/components/quick-add-button';
import { ResultCard } from '@/components/result-card';

import { CompactStatusBar } from '@/components/status-card';
import { PeriodCard, TodayCard, WeekCard } from '@/components/status-cards';
import type { EditableItem } from '@/components/summary-rows';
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
import { formatDayHeading, groupByDay, periodUse, todayUse, weekUse } from '@/domain/expense';
import type { Minor } from '@/domain/money';
import { formatPeriodName, inPeriod } from '@/domain/period';
import { periodAmount } from '@/domain/repeat';
import {
  ALL_EXPENSES,
  categoryFilter,
  type ExpenseFilter,
  filterExpenses,
  spendingByCategory,
} from '@/domain/spending';
import { takeExpenseAdded } from '@/lib/expense-added';
import { floatingButtonBottom, TAB_BAR_CLEARANCE } from '@/lib/layout';
import { useScrollRoom } from '@/lib/scroll-room';
import { useMoney } from '@/lib/use-money';
import { useScreenFocused } from '@/lib/use-screen-focused';

/** Home's lists under the cards, in the toggle's order (BR-DSH-06). */
const LISTS = ['expenses', 'income'] as const;

/**
 * How long home waits, back from recording an expense, before today's card
 * takes it in: the sheet closes and the list scrolls up first, in milliseconds.
 */
const TAKE_IN_DELAY = 400;

/** Home's status cards, in the pager's order (BR-DSH-07). */
const STATUS_CARDS = ['today', 'week', 'period'] as const;

/** The floating bar's gap below the safe area, and about its height, in points (BR-DSH-08). */
const FLOAT_TOP = 8;
const FLOAT_HEIGHT = 56;

/** How the floating bar comes and goes: a short eased slide and fade, no bounce. */
const floatIn = FadeInDown.duration(200).easing(EASE_OUT);
const floatOut = FadeOutUp.duration(150).easing(EASE_OUT);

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
  const room = useScrollRoom(insets.top + 16);
  const today = useToday();
  const version = useDataVersion();
  // A day of the period shown; null for the current one, which follows today.
  const [shownDay, setShownDay] = useState<IsoDate | null>(null);
  // Which list shows under the card; expenses first (BR-DSH-06).
  const [list, setList] = useState<'expenses' | 'income'>('expenses');
  // The rows slide in from the side of the list chosen, as the toggle orders them.
  const listSwitch = useListSwitch(list, LISTS);
  // The expense list's filter (BR-EXP-10), for the period it was chosen in.
  const [chosenFilter, setChosenFilter] = useState<{
    periodId: string | null;
    filter: ExpenseFilter;
  }>({ periodId: null, filter: ALL_EXPENSES });
  const day = shownDay ?? today;
  // The status card in view, which the floating bar shows (BR-DSH-08).
  const [card, setCard] = useState(0);
  // Where the cards' pager ends in the header, and whether it has scrolled up under the floating bar.
  const pagerBottom = useRef<number | null>(null);
  const [floating, setFloating] = useState(false);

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
      // A past period's totals as they stood at its end (BR-HIS-01).
      summary: records && periodSummary(records, current ? today : records.period.end),
      result: records && !current ? periodResult(records) : null,
      // A past period's chart as it stood at its end (BR-HIS-01).
      chart:
        records &&
        progressChart(records, current ? today : records.period.end, account.bigPurchaseSpread),
    };
    // `version` changes with every write, so the records are read again then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day, today, version]);

  // Today's numbers as they stood when home was left, shown until it is back
  // in front, so a change made meanwhile counts and moves where it can be seen.
  // Back from recording an expense, home first scrolls up to today's card, and shows it.
  const reduceMotion = useReduceMotion();
  const listRef = useRef<FlashListRef<ListItem>>(null);
  const [held, setHeld] = useState<typeof data.status>(null);
  const latestStatus = useRef(data.status);
  useEffect(() => {
    latestStatus.current = data.status;
  });
  const focused = useScreenFocused();
  useEffect(() => {
    if (!focused) {
      setHeld(latestStatus.current);
      return;
    }
    let release: ReturnType<typeof setTimeout> | undefined;
    const takingIn = takeExpenseAdded();
    if (takingIn) {
      listRef.current?.scrollToOffset({ offset: 0, animated: !reduceMotion });
      setCard(0);
    }
    if (reduceMotion || !takingIn) {
      setHeld(null);
    } else {
      release = setTimeout(() => setHeld(null), TAKE_IN_DELAY);
    }
    return () => clearTimeout(release);
  }, [focused, reduceMotion]);

  // Another period, or a category whose expenses are all gone, shows every expense again.
  const filter = ((): ExpenseFilter => {
    const chosen = chosenFilter.filter;
    if (chosenFilter.periodId !== (data.period?.id ?? null)) {
      return ALL_EXPENSES;
    }
    if (chosen.kind === 'categories') {
      // Drop chosen categories whose expenses are all gone; all again without any.
      const categoryIds = chosen.categoryIds.filter((id) =>
        data.spending.categories.some((c) => c.categoryId === id),
      );
      if (categoryIds.length === 0) {
        return ALL_EXPENSES;
      }
      return categoryIds.length === chosen.categoryIds.length
        ? chosen
        : { kind: 'categories', categoryIds };
    }
    if (chosen.kind === 'bigPurchases' && !data.expenses.some((e) => e.isBigPurchase)) {
      return ALL_EXPENSES;
    }
    return chosen;
  })();
  /** Filters the expense list, and shows it (BR-EXP-10). */
  const applyFilter = (next: ExpenseFilter) => {
    // Keep the chips where they are, however many rows the filter leaves.
    room.hold();
    setChosenFilter({ periodId: data.period?.id ?? null, filter: next });
    setList('expenses');
  };
  const filterKey = filter.kind === 'categories' ? filter.categoryIds.join() : filter.kind;
  const shownExpenses = useMemo(
    () => filterExpenses(data.expenses, filter),
    // `filter` is rebuilt each render; its parts decide what it keeps.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.expenses, filterKey],
  );

  /** Shows a period, or the current one, which then follows today again. */
  const show = (period: { start: IsoDate; end: IsoDate } | null) => {
    setShownDay(period && !inPeriod(period, today) ? period.start : null);
    // Another period starts on today's card again.
    setCard(0);
  };
  const money = useMoney(data.currency);
  // Each day's heading, then its expenses or extra income, newest first
  // (BR-DSH-06). The income list starts with the planned income, and the
  // unfiltered expense list with the fixed expenses, which have no day or
  // category for a filter to match.
  const items = useMemo((): ListItem[] => {
    if (list === 'expenses') {
      const days = groupByDay(shownExpenses).flatMap((day): ListItem[] => [
        { kind: 'day', date: day.date, total: day.total, income: false },
        ...day.expenses.map((expense, index): ListItem => ({
          kind: 'expense',
          expense,
          first: index === 0,
          last: index === day.expenses.length - 1,
        })),
      ]);
      if (filter.kind !== 'all') {
        return days;
      }
      return [
        { kind: 'planned', of: 'fixed-expenses' },
        ...(days.length > 0 ? days : [{ kind: 'nothing' } as const]),
      ];
    }
    const days = groupByDay(data.extraIncome).flatMap((day): ListItem[] => [
      { kind: 'day', date: day.date, total: day.total, income: true },
      ...day.expenses.map((income, index): ListItem => ({
        kind: 'income',
        income,
        first: index === 0,
        last: index === day.expenses.length - 1,
      })),
    ]);
    return [
      { kind: 'planned', of: 'income' },
      ...(days.length > 0 ? days : [{ kind: 'nothing' } as const]),
    ];
  }, [list, shownExpenses, filter.kind, data.extraIncome]);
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

  /** Scrolls back up to the status cards, from the floating bar (BR-DSH-08). */
  const scrollToCards = () =>
    listRef.current?.scrollToOffset({ offset: 0, animated: !reduceMotion });

  /**
   * Renders one of the status cards, or, `compact`, its page of the floating
   * bar (BR-DSH-07, BR-DSH-08). Only the card in view is `active`: the
   * pager's page, on the bar while it floats and on the cards otherwise.
   */
  const statusCard = (key: (typeof STATUS_CARDS)[number], compact = false) => {
    if (!data.status || !data.week || !data.records || !data.summary) {
      return null;
    }
    const shown = { compact, active: STATUS_CARDS[card] === key && floating === compact };
    switch (key) {
      case 'today':
        return <TodayCard status={held ?? data.status} money={money} {...shown} />;
      case 'week':
        return (
          <WeekCard status={data.week} period={data.records.period} money={money} {...shown} />
        );
      case 'period':
        return <PeriodCard summary={data.summary} money={money} {...shown} />;
    }
  };

  const header = (
    <View onLayout={room.onHeaderLayout} className="gap-6 pb-3">
      <View className="flex-row items-center justify-between gap-2">
        <PeriodArrow
          direction="previous"
          label={t('home.previousPeriod')}
          onPress={data.neighbours.previous && (() => show(data.neighbours.previous))}
        />
        {data.period ? (
          <PeriodTitle
            name={formatPeriodName(data.period, i18n.language)}
            onPress={() => data.period && router.push(`/period/${data.period.id}/summary`)}
          />
        ) : (
          <Text
            accessibilityRole="header"
            numberOfLines={1}
            className="flex-shrink text-center text-xl font-semibold text-black dark:text-white"
          >
            {t('home.today')}
          </Text>
        )}
        <PeriodArrow
          direction="next"
          label={t('home.nextPeriod')}
          onPress={data.neighbours.next && (() => show(data.neighbours.next))}
        />
      </View>

      {data.records && data.summary ? (
        <>
          {data.status && data.week ? (
            <View
              testID="status-cards"
              onLayout={(event) => {
                const { y, height } = event.nativeEvent.layout;
                pagerBottom.current = y + height;
              }}
            >
              <CardPager
                key={`status-${data.period?.id}`}
                height="tallest"
                page={card}
                onChange={setCard}
                pages={[
                  {
                    key: 'today',
                    label: t('home.today'),
                    card: <TitledCard title={t('home.today')}>{statusCard('today')}</TitledCard>,
                  },
                  {
                    key: 'week',
                    label: t('home.thisWeek'),
                    card: (
                      <TitledCard
                        title={t('home.thisWeek')}
                        detail={t('home.cardDays', {
                          days: t('home.daysLeft', { count: data.week.daysLeft }),
                        })}
                      >
                        {statusCard('week')}
                      </TitledCard>
                    ),
                  },
                  {
                    key: 'period',
                    label: t('home.thisPeriod'),
                    card: (
                      <TitledCard
                        title={t('home.thisPeriod')}
                        detail={t('home.cardDays', {
                          days: t('home.daysLeft', { count: data.summary.daysLeft }),
                        })}
                      >
                        {statusCard('period')}
                      </TitledCard>
                    ),
                  },
                ]}
              />
            </View>
          ) : (
            data.result && (
              <ResultCard
                result={data.result}
                savingTarget={data.summary.savingTarget}
                money={money}
              />
            )
          )}
          {data.chart &&
            (data.spending.categories.length > 0 ? (
              // Keyed by period, so another period starts on the chart again.
              <CardPager
                key={`chart-${data.period?.id}`}
                pages={[
                  {
                    key: 'chart',
                    label: t('home.chartCard'),
                    card: (
                      <ProgressChart
                        chart={data.chart}
                        money={money}
                        ended={!data.current}
                        onOpenDay={openDay}
                      />
                    ),
                  },
                  {
                    key: 'spending',
                    label: t('spending.title'),
                    card: (
                      <CategorySpending
                        spending={data.spending}
                        money={money}
                        onSelect={(categoryId) => applyFilter(categoryFilter(categoryId))}
                      />
                    ),
                  },
                ]}
              />
            ) : (
              <ProgressChart
                chart={data.chart}
                money={money}
                ended={!data.current}
                onOpenDay={openDay}
              />
            ))}
          <View className="gap-4 pt-2">
            <FloatingToggle
              label={t('home.show')}
              options={[
                { value: 'expenses', label: t('home.expenses') },
                { value: 'income', label: t('home.incomeTab') },
              ]}
              value={list}
              onChange={(next) => {
                // Keep the toggle where it is, however long the other list is.
                room.hold();
                setList(next);
              }}
            />
            {list === 'expenses' && data.expenses.length > 0 && (
              <ExpenseFilters
                categories={data.spending.categories}
                hasBigPurchases={data.expenses.some((expense) => expense.isBigPurchase)}
                value={filter}
                onChange={applyFilter}
              />
            )}
          </View>
        </>
      ) : (
        <Text className="text-base text-gray-500">{t('home.noPeriod')}</Text>
      )}
    </View>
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
            <ExpenseRow
              expense={item.expense}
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
            <IncomeRow
              income={item.income}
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
          keyExtractor={(item) => {
            switch (item.kind) {
              case 'day':
                return `day-${item.income ? 'income' : 'expense'}-${item.date}`;
              case 'expense':
                return item.expense.id;
              case 'income':
                return item.income.id;
              case 'planned':
                return `planned-${item.of}`;
              default:
                return item.kind;
            }
          }}
          getItemType={(item) => item.kind}
          renderItem={renderItem}
          ListHeaderComponent={header}
          ListFooterComponent={<View style={{ height: room.spacer }} />}
          // Rows a filter adds or removes don't scroll the list: the header and chips stay still.
          maintainVisibleContentPosition={{ disabled: true }}
          onLayout={room.onLayout}
          // The floating bar shows once the cards' bottom passes under it (BR-DSH-08).
          onScroll={(event) => {
            const bottom = pagerBottom.current;
            setFloating(
              bottom !== null &&
                event.nativeEvent.contentOffset.y > 16 + bottom - FLOAT_TOP - FLOAT_HEIGHT,
            );
          }}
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
            paddingTop: insets.top + 16, // as in useScrollRoom
            paddingBottom: insets.bottom + TAB_BAR_CLEARANCE + 88,
            paddingHorizontal: 24,
          }}
        />
      </ListSwitchProvider>

      {/* The card in view, as a thin bar that floats at the top once the cards have scrolled away (BR-DSH-08). */}
      {floating && data.status && data.week && data.summary && (
        <Animated.View
          entering={floatIn}
          exiting={floatOut}
          style={{ top: insets.top + FLOAT_TOP }}
          // Clipped to the pill, so the other cards show only while it is swiped.
          className="absolute left-6 right-6 overflow-hidden rounded-full"
        >
          {/* One glass pill, tinted as the card in view; tapping it scrolls back up to the cards. */}
          <CompactStatusBar
            use={[todayUse(held ?? data.status), weekUse(data.week), periodUse(data.summary)][card]}
            onPress={scrollToCards}
          >
            {/* Swiped like the cards, and kept on the same one; the cards' dots stand in for its own. */}
            <CardPager
              height="tallest"
              dots={false}
              page={card}
              onChange={setCard}
              pages={STATUS_CARDS.map((key) => ({
                key,
                label: key,
                card: statusCard(key, true),
              }))}
            />
          </CompactStatusBar>
        </Animated.View>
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

/**
 * Renders an arrow beside the title that shows the previous or next period
 * (BR-HIS-01). Without a period that way, it keeps its space, so the title
 * stays centered, but shows nothing.
 */
function PeriodArrow({
  direction,
  label,
  onPress,
}: {
  direction: 'previous' | 'next';
  label: string;
  onPress: (() => void) | null;
}) {
  if (!onPress) {
    return <View className="h-9 w-9" />;
  }
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      // Smaller than the title row's 44pt touch target, so the hit area makes up the rest.
      hitSlop={4}
      className="h-9 w-9 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-900"
    >
      <SymbolView
        name={
          direction === 'previous'
            ? { ios: 'chevron.left', android: 'chevron_left' }
            : { ios: 'chevron.right', android: 'chevron_right' }
        }
        size={14}
        weight="semibold"
        tintColor="#6B7280"
      />
    </PressableScale>
  );
}

/**
 * Renders a status card under its title, outside the card, e.g. "This week
 * (4 days left)" (BR-DSH-07), its days left smaller and lighter than its
 * name. The title swipes with its card; the card fills the rest of the page,
 * so the cards stay the same height.
 */
function TitledCard({
  title,
  detail,
  children,
}: {
  title: string;
  /** Follows the title, e.g. " (4 days left)", with its own spacing and brackets. */
  detail?: string;
  children: ReactNode;
}) {
  return (
    // `grow`, not `flex-1`: the pager sizes its pages from their content, so a
    // zero basis would collapse every card to nothing.
    <View className="grow gap-2">
      <Text
        accessibilityRole="header"
        numberOfLines={1}
        // A long title, e.g. French "Cette période (16 jours restants)", shrinks to stay on one line.
        adjustsFontSizeToFit
        className="px-1 text-2xl font-bold text-black dark:text-white"
      >
        {title}
        {/* Nested, so it stays on the title's line; smaller than the title, so iOS doesn't clip it. */}
        {detail && (
          <Text className="text-base font-medium text-gray-500 dark:text-gray-400">{detail}</Text>
        )}
      </Text>
      {children}
    </View>
  );
}

/**
 * Renders the home screen's title, the period's name (BR-PER-06), as a
 * button with a chevron that opens the period's summary (BR-DSH-03).
 */
function PeriodTitle({ name, onPress }: { name: string; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={name}
      accessibilityHint={t('home.periodSummaryHint')}
      onPress={onPress}
      hitSlop={8}
      className="flex-shrink flex-row items-center gap-1.5"
    >
      <Text
        numberOfLines={1}
        adjustsFontSizeToFit
        className="flex-shrink text-xl font-semibold text-black dark:text-white"
      >
        {name}
      </Text>
      <SymbolView
        name={{ ios: 'chevron.down', android: 'expand_more' }}
        size={14}
        weight="semibold"
        tintColor="#6B7280"
      />
    </PressableScale>
  );
}

/** An entry of the home screen's list: a day's heading, or one of its expenses. */
type ListItem =
  | { kind: 'day'; date: IsoDate; total: Minor; income: boolean }
  | { kind: 'expense'; expense: ListedExpense; first: boolean; last: boolean }
  | { kind: 'income'; income: ListedIncome; first: boolean; last: boolean }
  /** The period's planned income or fixed expenses, as one card opening their editor. */
  | { kind: 'planned'; of: Extract<EditableItem, 'income' | 'fixed-expenses'> }
  /** What the list says without any day: no extra income, or no expenses yet. */
  | { kind: 'nothing' };

/**
 * Renders the period's planned income or fixed expenses at the top of their
 * list (BR-DSH-06): a heading with their total, and one compact card, the
 * same height for any number of items, naming them on one line, e.g.
 * "Tuition, Netflix, Water, …", with how many there are. It opens their
 * editor (BR-INC-01, BR-INC-02), which lists them in full; screen readers
 * hear every item with its amount. Callers pass each item's amount for the
 * period (BR-INC-07). Without items, the card offers to add
 * some, e.g. "Add fixed expenses".
 */
function PlannedItems({
  title,
  addLabel,
  items,
  money,
  onPress,
}: {
  title: string;
  addLabel: string;
  items: { id: string; name: string; amount: Minor }[];
  money: (amount: Minor) => string;
  onPress: () => void;
}) {
  const { t } = useTranslation();
  const total = items.reduce((sum, item) => sum + item.amount, 0);
  return (
    <View>
      <DayHeading label={title} total={money(total)} />
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={
          items.length > 0
            ? items.map((item) => `${item.name}, ${money(item.amount)}`).join('; ')
            : addLabel
        }
        accessibilityHint={t('home.editHint')}
        onPress={onPress}
        className="min-h-14 flex-row items-center gap-3 rounded-3xl bg-gray-100 px-4 py-3 dark:bg-gray-900"
      >
        {items.length > 0 ? (
          // One line of names, however many items: the editor lists them in full.
          <View className="flex-1 gap-0.5">
            <Text numberOfLines={1} className="text-base font-semibold text-black dark:text-white">
              {items.map((item) => item.name).join(', ')}
            </Text>
            <Text className="text-sm text-gray-500 dark:text-gray-400">
              {t('home.itemCount', { count: items.length })}
            </Text>
          </View>
        ) : (
          <Text className="flex-1 text-base font-semibold text-emerald-600 dark:text-emerald-400">
            {addLabel}
          </Text>
        )}
        <SymbolView
          name={{ ios: 'chevron.right', android: 'chevron_right' }}
          size={12}
          tintColor="#9CA3AF"
        />
      </PressableScale>
    </View>
  );
}

/**
 * Renders a day's heading in the list, with the total of its expenses on the
 * right, lined up with the amounts in its card, e.g. "Yesterday   ¥2,000". It reads as one heading to screen
 * readers, e.g. "Yesterday: ¥2,000 in total".
 */
function DayHeading({ label, total }: { label: string; total: string }) {
  const { t } = useTranslation();
  return (
    <View
      accessible
      accessibilityRole="header"
      accessibilityLabel={t('home.dayTotal', { day: label, amount: total })}
      className="flex-row items-baseline justify-between gap-4 pb-3 pl-1 pr-4 pt-7"
    >
      <Text className="text-xl font-bold text-black dark:text-white">{label}</Text>
      <Text className="text-base font-semibold text-gray-500 dark:text-gray-400">{total}</Text>
    </View>
  );
}

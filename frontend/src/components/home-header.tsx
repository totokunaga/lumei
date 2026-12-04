import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { type LayoutChangeEvent, Text, View } from 'react-native';

import type {
  PeriodResult,
  PeriodSummary,
  ProgressChart as ChartData,
} from '@/domain/calculations';
import type { IsoDate } from '@/domain/date';
import type { HomeList } from '@/domain/home-list';
import type { Minor } from '@/domain/money';
import { formatPeriodName, type Period } from '@/domain/period';
import { categoryFilter, type ExpenseFilter, type SpendingByCategory } from '@/domain/spending';

import { CardPager } from './card-pager';
import { CategorySpending } from './category-spending';
import { ExpenseFilters } from './expense-filters';
import { FloatingToggle } from './floating-toggle';
import { PressableScale } from './pressable-scale';
import { ProgressChart } from './progress-chart';
import { ResultCard } from './result-card';
import { type CurrentNumbers, STATUS_CARDS, StatusCardFor } from './status-cards';

/** Props of `HomeHeader`. */
interface HomeHeaderProps {
  /** Measures the header, for the room under the list (`useScrollRoom`). */
  onLayout: (event: LayoutChangeEvent) => void;
  /** The period shown; null when none covers the day. */
  period: (Period & { id: string }) | null;
  /** The periods before and after it, null where there is none. */
  neighbours: { previous: Period | null; next: Period | null };
  /** Shows another period. */
  onShow: (period: Period) => void;
  /** The current period's numbers; null for a past period, which shows its result. */
  numbers: CurrentNumbers | null;
  /** The status card in view, as its index in `STATUS_CARDS`. */
  card: number;
  onCardChange: (card: number) => void;
  /** Whether the card in view floats as the bar instead (BR-DSH-08). */
  floating: boolean;
  /** Measures the status cards, for when the bar floats (`useFloatingBar`). */
  onCardsLayout: (event: LayoutChangeEvent) => void;
  /** The period's totals and chart; null without a period. */
  summary: PeriodSummary | null;
  chart: ChartData | null;
  /** A past period's result (BR-HIS-02); null for the current one. */
  result: PeriodResult | null;
  spending: SpendingByCategory;
  /** Whether the period has ended, so its chart is drawn whole. */
  ended: boolean;
  onOpenDay: (date: IsoDate) => void;
  money: (amount: Minor) => string;
  /** The list shown under the header. */
  list: HomeList;
  onListChange: (list: HomeList) => void;
  /** The period's expenses, which decide the filter chips. */
  expenses: readonly { isBigPurchase: boolean }[];
  filter: ExpenseFilter;
  onFilter: (filter: ExpenseFilter) => void;
}

/** Each status card's title above it, e.g. "This week" (BR-DSH-07). */
const CARD_TITLES = {
  today: 'home.today',
  week: 'home.thisWeek',
  period: 'home.thisPeriod',
} as const;

/**
 * Renders the head of the home screen's list (BR-DSH-06): the title naming
 * the period (BR-PER-06), which opens its summary (BR-DSH-03), between arrows
 * to the periods beside it (BR-HIS-01). For the current period, the status
 * cards to swipe between (BR-DSH-07), only the one in view active, and none
 * while it floats as the bar (BR-DSH-08); for a past period, its result
 * (BR-HIS-02). Then the chart (BR-CHT-01) with, swiped to beside it, the
 * spending by category (BR-HIS-04), whose categories filter the list, and the
 * toggle between expenses and income with the expense filters (BR-EXP-10).
 * Without a period, it says so under the title.
 */
export function HomeHeader(props: HomeHeaderProps) {
  const { t } = useTranslation();
  const { period, summary, numbers, chart, money } = props;
  return (
    <View onLayout={props.onLayout} className="gap-6 pb-3">
      <PeriodNav period={period} neighbours={props.neighbours} onShow={props.onShow} />

      {summary ? (
        <>
          {numbers ? (
            <View testID="status-cards" onLayout={props.onCardsLayout}>
              <CardPager
                key={`status-${period?.id}`}
                height="tallest"
                page={props.card}
                onChange={props.onCardChange}
                pages={STATUS_CARDS.map((kind) => {
                  // The week's and the period's titles say their days left; today's needs none.
                  const daysLeft = {
                    today: null,
                    week: numbers.week.daysLeft,
                    period: numbers.summary.daysLeft,
                  }[kind];
                  return {
                    key: kind,
                    label: t(CARD_TITLES[kind]),
                    card: (
                      <TitledCard
                        title={t(CARD_TITLES[kind])}
                        detail={
                          daysLeft === null
                            ? undefined
                            : t('home.cardDays', { days: t('home.daysLeft', { count: daysLeft }) })
                        }
                      >
                        <StatusCardFor
                          kind={kind}
                          numbers={numbers}
                          money={money}
                          active={STATUS_CARDS[props.card] === kind && !props.floating}
                        />
                      </TitledCard>
                    ),
                  };
                })}
              />
            </View>
          ) : (
            props.result && (
              <ResultCard result={props.result} savingTarget={summary.savingTarget} money={money} />
            )
          )}
          {chart &&
            (props.spending.categories.length > 0 ? (
              // Keyed by period, so another period starts on the chart again.
              <CardPager
                key={`chart-${period?.id}`}
                pages={[
                  {
                    key: 'chart',
                    label: t('home.chartCard'),
                    card: (
                      <ProgressChart
                        chart={chart}
                        money={money}
                        ended={props.ended}
                        onOpenDay={props.onOpenDay}
                      />
                    ),
                  },
                  {
                    key: 'spending',
                    label: t('spending.title'),
                    card: (
                      <CategorySpending
                        spending={props.spending}
                        money={money}
                        onSelect={(categoryId) => props.onFilter(categoryFilter(categoryId))}
                      />
                    ),
                  },
                ]}
              />
            ) : (
              <ProgressChart
                chart={chart}
                money={money}
                ended={props.ended}
                onOpenDay={props.onOpenDay}
              />
            ))}
          <View className="gap-4 pt-2">
            <FloatingToggle
              label={t('home.show')}
              options={[
                { value: 'expenses', label: t('home.expenses') },
                { value: 'income', label: t('home.incomeTab') },
              ]}
              value={props.list}
              onChange={props.onListChange}
            />
            {props.list === 'expenses' && props.expenses.length > 0 && (
              <ExpenseFilters
                categories={props.spending.categories}
                hasBigPurchases={props.expenses.some((expense) => expense.isBigPurchase)}
                value={props.filter}
                onChange={props.onFilter}
              />
            )}
          </View>
        </>
      ) : (
        <Text className="text-base text-gray-500">{t('home.noPeriod')}</Text>
      )}
    </View>
  );
}

/**
 * Renders the title row: the period's name, which opens its summary, between
 * the arrows to the previous and next periods (BR-HIS-01); "Today" when no
 * period covers the day.
 */
function PeriodNav({
  period,
  neighbours,
  onShow,
}: Pick<HomeHeaderProps, 'period' | 'neighbours' | 'onShow'>) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const { previous, next } = neighbours;
  return (
    <View className="flex-row items-center justify-between gap-2">
      <PeriodArrow
        direction="previous"
        label={t('home.previousPeriod')}
        onPress={previous && (() => onShow(previous))}
      />
      {period ? (
        <PeriodTitle
          name={formatPeriodName(period, i18n.language)}
          onPress={() => router.push(`/period/${period.id}/summary`)}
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
        onPress={next && (() => onShow(next))}
      />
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

import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FLOW_COLORS, MoneyFlow } from '@/components/money-flow';
import { riseIn } from '@/components/motion';
import { PressableScale } from '@/components/pressable-scale';
import { type EditableItem, type SummaryRow, SummaryRows } from '@/components/summary-rows';
import { useDataVersion } from '@/db/changes';
import { database } from '@/db/client';
import { readPeriodItems, readPeriodRecords, readSettings } from '@/db/records';
import { useToday } from '@/db/use-today';
import { periodSummary } from '@/domain/calculations';
import { type CurrencyCode, formatMoney, type Minor } from '@/domain/money';
import { formatPeriodName, formatPeriodRange, inPeriod } from '@/domain/period';

/**
 * Renders the sheet the home screen's title opens (BR-DSH-03): the period's
 * name and dates (BR-PER-06), with the current period's days left under them
 * (BR-CALC-01), then a bar of where the period's income goes (`MoneyFlow`),
 * then its summary in three groups: income (planned), the saving target
 * with the budget left under it (BR-CALC-08), and expenses (fixed expenses
 * and spending to date). A past
 * period shows its totals as they stood at its end, its spending without the
 * budget left (BR-HIS-01). Income, fixed expenses, and the target open their editor
 * (BR-INC-01, BR-TGT-01, BR-HIS-03), and every number follows a save at
 * once (BR-DSH-04).
 */
export default function PeriodSummaryScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const today = useToday();
  const version = useDataVersion();

  const data = useMemo(() => {
    const db = database();
    const period = readPeriodItems(db, id)?.period ?? null;
    const records = period && readPeriodRecords(db, period.start);
    const current = !!period && inPeriod(period, today);
    return {
      currency: (readSettings(db)?.currency ?? 'USD') as CurrencyCode,
      period,
      current,
      // A past period's totals as they stood at its end (BR-HIS-01).
      summary: records && periodSummary(records, current ? today : records.period.end),
    };
    // `version` changes with every write, so the records are read again then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, today, version]);

  const money = (amount: Minor) => formatMoney(amount, data.currency, i18n.language);
  const { period, summary, current } = data;
  // The summary in three groups: income, the saving target set aside from it,
  // then expenses. A row in the money bar has its part's dot.
  const groups: { key: string; title: string; rows: SummaryRow[] }[] = summary
    ? [
        {
          key: 'income',
          title: t('home.incomeTab'),
          rows: [{ label: t('home.income'), value: summary.income, edit: 'income' }],
        },
        {
          key: 'target',
          title: t('home.savingTarget'),
          rows: [
            {
              label: t('home.savingTarget'),
              value: summary.savingTarget,
              edit: 'target',
              dot: FLOW_COLORS.target,
            },
            // What can still be spent beside what is kept; negative, in red,
            // once the period is overspent (BR-DSH-02). Only a current period has one.
            ...(current
              ? [{ label: t('home.budgetLeft'), value: summary.budgetLeft, dot: FLOW_COLORS.left }]
              : []),
          ],
        },
        {
          key: 'expenses',
          title: t('home.expenses'),
          rows: [
            {
              label: t('home.fixedExpenses'),
              value: summary.fixedExpenses,
              edit: 'fixed-expenses',
              dot: FLOW_COLORS.fixed,
            },
            current
              ? {
                  label: t('home.spentToDate'),
                  value: summary.spentToDate,
                  dot: summary.budgetLeft < 0 ? FLOW_COLORS.over : FLOW_COLORS.spent,
                }
              : { label: t('home.spent'), value: summary.spentToDate, dot: FLOW_COLORS.spent },
          ],
        },
      ]
    : [];
  const edit = (item: EditableItem) => router.push(`/period/${id}/${item}`);

  return (
    <View className="flex-1 bg-white dark:bg-black">
      <View className="flex-row items-start gap-4 px-6 pb-2 pt-6">
        {/* As wide as the close button, so the title and range center on the screen. */}
        <View className="h-10 w-10" />
        <View className="flex-1 items-center gap-1">
          <Text
            accessibilityRole="header"
            className="text-center text-3xl font-bold text-black dark:text-white"
          >
            {period ? formatPeriodName(period, i18n.language) : t('home.noPeriod')}
          </Text>
          {period && (
            <Text className="text-center text-base text-gray-500 dark:text-gray-400">
              {formatPeriodRange(period, t, i18n.language)}
            </Text>
          )}
          {current && summary && <DaysLeft count={summary.daysLeft} />}
        </View>
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t('expense.close')}
          onPress={() => router.back()}
          className="h-10 w-10 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-900"
        >
          <SymbolView name={{ ios: 'xmark', android: 'close' }} size={16} tintColor="#6B7280" />
        </PressableScale>
      </View>

      <ScrollView
        contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}
        contentContainerClassName="gap-8 px-6 pt-6"
      >
        {summary && (
          <Animated.View entering={riseIn()}>
            <MoneyFlow summary={summary} />
          </Animated.View>
        )}
        {/* Each group rises in a beat after the one above it. */}
        {groups.map((group, index) => (
          <Animated.View key={group.key} entering={riseIn(80 * (index + 1))}>
            <SummaryRows title={group.title} rows={group.rows} money={money} onEdit={edit} />
          </Animated.View>
        ))}
      </ScrollView>
    </View>
  );
}

/**
 * Renders the current period's days left (BR-CALC-01) under the sheet's
 * title, e.g. "16 days left", with the number larger than the words around
 * it, wherever the app language puts it ("あと16日" in Japanese).
 */
function DaysLeft({ count }: { count: number }) {
  const { t } = useTranslation();
  const text = t('home.daysLeft', { count });
  const at = text.indexOf(String(count));
  const words = 'text-base font-semibold text-gray-600 dark:text-gray-400';
  const before = text.slice(0, at);
  const after = text.slice(at + String(count).length);
  // Side by side on one baseline, not nested: a nested Text takes the outer
  // one's line height, which cuts the big number off on iOS.
  return (
    <View
      accessible
      accessibilityLabel={text}
      className="mt-3 flex-row items-baseline justify-center gap-1"
    >
      {before.trim() !== '' && <Text className={words}>{before.trim()}</Text>}
      <Text className="text-4xl font-bold text-black dark:text-white">{count}</Text>
      {after.trim() !== '' && <Text className={words}>{after.trim()}</Text>}
    </View>
  );
}

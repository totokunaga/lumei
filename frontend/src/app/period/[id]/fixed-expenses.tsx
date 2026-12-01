import { useLocalSearchParams, useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { CountingText } from '@/components/counting-text';
import { PressableScale } from '@/components/pressable-scale';
import { SheetHeader } from '@/components/record-sheet';
import { ReorderableList } from '@/components/reorderable-list';
import { database } from '@/db/client';
import { reorderFixedExpenses } from '@/db/records';
import { usePeriodItems } from '@/db/use-period-items';
import { fixedExpenseIcon } from '@/domain/emoji';
import { formatMoney, type Minor } from '@/domain/money';
import { formatPeriodRange } from '@/domain/period';
import { fixedExpensesTotal, periodAmount, type Repeat } from '@/domain/repeat';

/** A fixed expense as its row shows it. */
interface Row {
  id: string;
  /** The emoji it shows, 💰 without one of its own (BR-INC-02). */
  icon: string;
  name: string;
  /** What it comes to in the period, formatted, e.g. "¥2,000" (BR-CALC-11). */
  amount: string;
  /** How it repeats, e.g. "Every 2 weeks"; null for once a period. */
  repeats: string | null;
}

/**
 * Renders a fixed expense's row: its icon in a circle, as an expense's
 * category emoji is, its name with how it repeats under it, and its amount
 * for the period.
 */
function FixedExpenseLabel({ row }: { row: Row }) {
  return (
    <>
      <View className="h-11 w-11 items-center justify-center rounded-full bg-white dark:bg-gray-800">
        <Text className="text-xl">{row.icon}</Text>
      </View>
      <View className="flex-1 justify-center">
        <Text numberOfLines={1} className="text-base font-semibold text-black dark:text-white">
          {row.name}
        </Text>
        {row.repeats && (
          <Text numberOfLines={1} className="text-sm text-gray-500 dark:text-gray-400">
            {row.repeats}
          </Text>
        )}
      </View>
      <Text className="text-base font-semibold text-black dark:text-white">{row.amount}</Text>
      <SymbolView
        name={{ ios: 'chevron.right', android: 'chevron_right' }}
        size={12}
        tintColor="#9CA3AF"
      />
    </>
  );
}

/**
 * Renders the sheet listing a period's fixed expenses (BR-INC-02), current
 * or past (BR-HIS-03): each item's icon and name, how it repeats, and what it comes
 * to in the period, counted as often as it is charged in it (BR-INC-07,
 * BR-CALC-11), then the period's total. Tapping an item opens its sheet,
 * and "Add a fixed expense" opens an empty one. Dragging a row by its handle
 * reorders the items, saved at once (BR-INC-05). Changes apply to that
 * period only (BR-INC-03), and the list and today's numbers update straight
 * away.
 */
export default function PeriodFixedExpensesScreen() {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { items, currency } = usePeriodItems(id);
  if (!items) {
    return null;
  }
  const { period, fixedExpenses } = items;

  /** Formats an amount in the account currency, e.g. "¥100,000". */
  const money = (amount: Minor) => formatMoney(amount, currency, i18n.language);
  /** Says how a repeat repeats: "Weekly" for every week, "Every 2 weeks" for more. */
  const repeatText = (repeat: Repeat | null) =>
    !repeat
      ? null
      : repeat.every === 1
        ? t(`setup.items.repeat.${repeat.unit}`)
        : t(`fixedExpense.every.${repeat.unit}`, { count: repeat.every });
  const rows: Row[] = fixedExpenses.map((item) => ({
    id: item.id,
    icon: fixedExpenseIcon(item.icon),
    name: item.name,
    amount: money(periodAmount(period, item)),
    repeats: repeatText(item.repeat),
  }));

  return (
    <View className="flex-1 bg-white dark:bg-black">
      <SheetHeader title={t('budget.fixedExpenses.title')} />
      <Text className="px-6 pb-4 text-base text-gray-500 dark:text-gray-400">
        {t('budget.forPeriod', { range: formatPeriodRange(period, t, i18n.language) })}
      </Text>

      <ScrollView contentContainerClassName="gap-2 px-6 pb-6 pt-2">
        {rows.length > 0 ? (
          <ReorderableList
            items={rows}
            itemLabel={(row) => [row.name, row.amount, row.repeats].filter(Boolean).join(', ')}
            renderItem={(row) => <FixedExpenseLabel row={row} />}
            onPressItem={(row) => router.push(`/period/${period.id}/fixed-expense/${row.id}`)}
            onReorder={(ids) => reorderFixedExpenses(database(), period.id, ids, Date.now())}
          />
        ) : (
          <Text className="px-1 py-4 text-base text-gray-500 dark:text-gray-400">
            {t('fixedExpense.empty')}
          </Text>
        )}
        <PressableScale
          accessibilityRole="button"
          onPress={() => router.push(`/period/${period.id}/fixed-expense/new`)}
          className="min-h-14 flex-row items-center gap-3 rounded-2xl px-4"
        >
          <SymbolView
            name={{ ios: 'plus.circle.fill', android: 'add_circle' }}
            size={22}
            tintColor="#10B981"
          />
          <Text className="text-base font-semibold text-emerald-600 dark:text-emerald-400">
            {t('setup.fixedExpenses.add')}
          </Text>
        </PressableScale>
        {rows.length > 1 && (
          <Text className="px-1 text-sm text-gray-500 dark:text-gray-400">
            {t('setup.items.reorderHint')}
          </Text>
        )}
      </ScrollView>

      <View style={{ paddingBottom: insets.bottom + 12 }} className="px-6 pt-3">
        <CountingText
          value={fixedExpensesTotal(period, fixedExpenses)}
          format={(amount) => t('setup.items.total', { amount: money(amount) })}
          className="text-center text-base font-semibold text-gray-500 dark:text-gray-400"
        />
      </View>
    </View>
  );
}

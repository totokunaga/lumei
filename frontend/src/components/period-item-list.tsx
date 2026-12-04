import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, useColorScheme, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { database } from '@/db/client';
import { usePeriodItems } from '@/db/use-period-items';
import { itemIcon } from '@/domain/emoji';
import type { Minor } from '@/domain/money';
import { formatPeriodRange } from '@/domain/period';
import { periodAmount, periodTotal } from '@/domain/repeat';
import { useMoney } from '@/lib/use-money';

import { CountingText } from './counting-text';
import { type PeriodItemKind, PERIOD_ITEM_KINDS } from './period-item-kinds';
import { PressableScale } from './pressable-scale';
import { repeatSummary } from './repeat-fields';
import { SheetHeader } from './sheet-frame';
import { ReorderableList } from './reorderable-list';

/** One of a period's items as its row shows it. */
interface PeriodItemRow {
  id: string;
  name: string;
  /** What it comes to in the period, in minor units (BR-CALC-11). */
  amount: Minor;
  /** An emoji shown in a circle before the name. */
  icon: string;
  /** A line under the name, e.g. "Every 2 weeks"; omitted or null for none. */
  detail?: string | null;
}

/**
 * Renders a row's content: its icon in a circle, as an expense's category
 * emoji is, its name with its detail under it, and its amount.
 */
function ItemLabel({ row, money }: { row: PeriodItemRow; money: (amount: Minor) => string }) {
  return (
    <>
      <View className="h-11 w-11 items-center justify-center rounded-full bg-white dark:bg-gray-800">
        <Text className="text-xl">{row.icon}</Text>
      </View>
      <View className="flex-1 justify-center">
        <Text numberOfLines={1} className="text-base font-semibold text-black dark:text-white">
          {row.name}
        </Text>
        {row.detail && (
          <Text numberOfLines={1} className="text-sm text-gray-500 dark:text-gray-400">
            {row.detail}
          </Text>
        )}
      </View>
      <Text className="text-base font-semibold text-black dark:text-white">
        {money(row.amount)}
      </Text>
      <SymbolView
        name={{ ios: 'chevron.right', android: 'chevron_right' }}
        size={12}
        tintColor="#9CA3AF"
      />
    </>
  );
}

/**
 * Renders the sheet listing a period's items of a kind, its planned income
 * (BR-INC-01) or fixed expenses (BR-INC-02), set up in `PERIOD_ITEM_KINDS`:
 * the title and the period's dates, the kind's header if it has one, a row
 * per item with its icon, name, how it repeats, and its amount for the
 * period (BR-INC-07, BR-CALC-11), then "Add", centered under them, and the
 * total pinned at the bottom. Tapping a row opens its sheet, "Add" opens an
 * empty one, and dragging a row by its handle reorders the items, saved at
 * once (BR-INC-05). It reads them again after every write, and shows nothing
 * for a period that no longer exists. Screen readers hear each row as its
 * name, amount, and detail, e.g. "House Rent, ¥30,000, Every 2 weeks".
 */
export function PeriodItemList({ kind, periodId }: { kind: PeriodItemKind; periodId: string }) {
  const { t, i18n } = useTranslation();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const dark = useColorScheme() === 'dark';
  const { items, currency } = usePeriodItems(periodId);
  const money = useMoney(currency);
  if (!items) {
    return null;
  }
  const config = PERIOD_ITEM_KINDS[kind];
  const { period } = items;
  const listed = config.items(items);
  const rows: PeriodItemRow[] = listed.map((item) => ({
    id: item.id,
    // 💰 for one without an icon of its own.
    icon: itemIcon(item.icon),
    name: item.name,
    amount: periodAmount(period, item),
    detail: repeatSummary(t, item.repeat),
  }));
  const Header = config.header;

  return (
    <View className="flex-1 bg-white dark:bg-black">
      <SheetHeader title={t(config.listTitle)} />
      <Text className="px-6 pb-4 text-base text-gray-500 dark:text-gray-400">
        {t('budget.forPeriod', { range: formatPeriodRange(period, t, i18n.language) })}
      </Text>

      <ScrollView contentContainerClassName="gap-2 px-6 pb-6 pt-2">
        {Header && (
          <View className="pb-4">
            <Header items={items} currency={currency} />
          </View>
        )}
        {rows.length > 0 ? (
          <ReorderableList
            items={rows}
            itemLabel={(row) =>
              [row.name, money(row.amount), row.detail].filter(Boolean).join(', ')
            }
            renderItem={(row) => <ItemLabel row={row} money={money} />}
            onPressItem={(row) => router.push(`/period/${period.id}/${config.route}/${row.id}`)}
            onReorder={(ids) => config.reorder(database(), period.id, ids, Date.now())}
          />
        ) : (
          <Text className="px-1 py-4 text-base text-gray-500 dark:text-gray-400">
            {t(config.empty)}
          </Text>
        )}
        {/* Says only "Add" beside the list; screen readers hear what it adds. */}
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={t(config.addAccessibilityLabel)}
          onPress={() => router.push(`/period/${period.id}/${config.route}/new`)}
          className="min-h-16 flex-row items-center justify-center gap-1.5 rounded-2xl px-4"
        >
          <SymbolView
            name={{ ios: 'plus.circle.fill', android: 'add_circle' }}
            size={28}
            tintColor={dark ? '#9CA3AF' : '#6B7280'}
          />
          <Text className="text-xl font-semibold text-gray-500 dark:text-gray-400">
            {t(config.addLabel)}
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
          value={periodTotal(period, listed)}
          format={(amount) => t('setup.items.total', { amount: money(amount) })}
          className="text-center text-base font-semibold text-gray-500 dark:text-gray-400"
        />
      </View>
    </View>
  );
}

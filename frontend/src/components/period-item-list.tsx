import { SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ScrollView, Text, useColorScheme, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { formatMoney, type CurrencyCode, type Minor } from '@/domain/money';
import { formatPeriodRange, type Period } from '@/domain/period';

import { CountingText } from './counting-text';
import { PressableScale } from './pressable-scale';
import { SheetHeader } from './record-sheet';
import { ReorderableList } from './reorderable-list';

/** One of a period's items as its row shows it. */
export interface PeriodItemRow {
  id: string;
  name: string;
  /** What it comes to in the period, in minor units (BR-CALC-11). */
  amount: Minor;
  /** An emoji shown in a circle before the name. */
  icon: string;
  /** A line under the name, e.g. "Every 2 weeks"; omitted or null for none. */
  detail?: string | null;
}

/** Props of `PeriodItemList`. */
interface PeriodItemListProps {
  title: string;
  period: Period;
  currency: CurrencyCode;
  rows: readonly PeriodItemRow[];
  /** Shown above the rows, e.g. the fixed expenses' share of income (BR-INC-02); none when omitted. */
  header?: ReactNode;
  /** Shown instead of the rows when there are none. */
  empty: string;
  /** The add button's visible text, e.g. "Add", and what screen readers hear, e.g. "Add income". */
  add: { label: string; accessibilityLabel: string; onPress: () => void };
  /** Opens an item's sheet. */
  onOpen: (id: string) => void;
  /** Saves the items' new order, every ID in it (BR-INC-05). */
  onReorder: (ids: string[]) => void;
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
 * Renders the sheet listing a period's items, e.g. its planned income
 * (BR-INC-01) or fixed expenses (BR-INC-02): the title and the period's
 * dates, a row per item with its icon, name, and amount for the period, then "Add",
 * centered under them, and the total pinned at the bottom. Tapping a row
 * opens it, and dragging a row by its handle reorders the items (BR-INC-05).
 * Screen readers hear each row as its name, amount, and detail, e.g.
 * "House Rent, ¥30,000, Every 2 weeks".
 */
export function PeriodItemList({
  title,
  period,
  currency,
  rows,
  header,
  empty,
  add,
  onOpen,
  onReorder,
}: PeriodItemListProps) {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();
  const dark = useColorScheme() === 'dark';

  /** Formats an amount in the account currency, e.g. "¥100,000". */
  const money = (amount: Minor) => formatMoney(amount, currency, i18n.language);

  return (
    <View className="flex-1 bg-white dark:bg-black">
      <SheetHeader title={title} />
      <Text className="px-6 pb-4 text-base text-gray-500 dark:text-gray-400">
        {t('budget.forPeriod', { range: formatPeriodRange(period, t, i18n.language) })}
      </Text>

      <ScrollView contentContainerClassName="gap-2 px-6 pb-6 pt-2">
        {header && <View className="pb-4">{header}</View>}
        {rows.length > 0 ? (
          <ReorderableList
            items={rows}
            itemLabel={(row) =>
              [row.name, money(row.amount), row.detail].filter(Boolean).join(', ')
            }
            renderItem={(row) => <ItemLabel row={row} money={money} />}
            onPressItem={(row) => onOpen(row.id)}
            onReorder={onReorder}
          />
        ) : (
          <Text className="px-1 py-4 text-base text-gray-500 dark:text-gray-400">{empty}</Text>
        )}
        {/* Says only "Add" beside the list; screen readers hear what it adds. */}
        <PressableScale
          accessibilityRole="button"
          accessibilityLabel={add.accessibilityLabel}
          onPress={add.onPress}
          className="min-h-16 flex-row items-center justify-center gap-1.5 rounded-2xl px-4"
        >
          <SymbolView
            name={{ ios: 'plus.circle.fill', android: 'add_circle' }}
            size={28}
            tintColor={dark ? '#9CA3AF' : '#6B7280'}
          />
          <Text className="text-xl font-semibold text-gray-500 dark:text-gray-400">
            {add.label}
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
          value={rows.reduce((total, row) => total + row.amount, 0)}
          format={(amount) => t('setup.items.total', { amount: money(amount) })}
          className="text-center text-base font-semibold text-gray-500 dark:text-gray-400"
        />
      </View>
    </View>
  );
}

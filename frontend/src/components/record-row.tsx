import type { TFunction } from 'i18next';
import { SymbolView } from 'expo-symbols';
import { memo, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import type { ListedExpense, ListedIncome, SyncState } from '@/db/records';
import type { IsoDate } from '@/domain/date';
import { formatExpenseClock, formatExpenseTime } from '@/domain/expense';
import type { Minor } from '@/domain/money';

import { PressableScale } from './pressable-scale';
import { closeSwipedRow, type SwipeControls, SwipeToDelete } from './swipe-to-delete';

/** The icon and screen-reader text of a record that isn't synced (BR-OFF-04). */
const syncMarks: Record<
  Exclude<SyncState, 'synced'>,
  {
    symbol: {
      ios: 'icloud.slash' | 'exclamationmark.icloud';
      android: 'cloud_off' | 'sync_problem';
    };
    color: string;
    label: 'home.notSynced' | 'home.syncFailed';
  }
> = {
  pending: {
    symbol: { ios: 'icloud.slash', android: 'cloud_off' },
    color: '#9CA3AF',
    label: 'home.notSynced',
  },
  failed: {
    symbol: { ios: 'exclamationmark.icloud', android: 'sync_problem' },
    color: '#EF4444',
    label: 'home.syncFailed',
  },
};

/** An expense or an extra income, as a row of the home screen's list shows it. */
type ListedRecord =
  { kind: 'expense'; record: ListedExpense } | { kind: 'income'; record: ListedIncome };

/** Props of `RecordRow`. */
type RecordRowProps = ListedRecord & {
  /** Today's date, which decides "Today" and "Yesterday" (BR-DSH-05). */
  today: IsoDate;
  /** Formats an amount in the account currency, e.g. 1200 as "¥1,200". */
  money: (amount: Minor) => string;
  /** Opens the record to edit or delete it (BR-EXP-06, BR-INC-06). */
  onPress: (id: string) => void;
  /** Deletes the record, offering to undo (BR-EXP-06). */
  onDelete: (id: string) => void;
  /** Rounds the top of its day's card, as the day's first row. */
  first: boolean;
  /** Rounds the bottom of its day's card, as the day's last row. */
  last: boolean;
};

/**
 * Works out what a row shows of its record and what screen readers hear: an
 * expense's category emoji and name, with a tag for a big purchase
 * (BR-EXP-05), and its amount; or an extra income's 💵 and description, or
 * "Extra income" without one, and its amount as a green "+¥3,000".
 * @returns The row's texts, its amount's color, and its delete action's name.
 */
const rowContent = (
  { kind, record }: ListedRecord,
  today: IsoDate,
  money: (amount: Minor) => string,
  t: TFunction,
  locale: string,
) => {
  if (kind === 'expense') {
    const amount = money(record.amount);
    const values = {
      category: record.categoryName,
      amount,
      when: formatExpenseTime(record.spentAt, today, t, locale),
    };
    return {
      emoji: record.categoryEmoji,
      name: record.categoryName,
      bigPurchase: record.isBigPurchase,
      at: record.spentAt,
      amount,
      amountColor: 'text-black dark:text-white',
      label: record.isBigPurchase
        ? t('home.expenseLabelBig', values)
        : t('home.expenseLabel', values),
      deleteLabel: t('expense.delete'),
    };
  }
  const name = record.description ?? t('home.extraIncome');
  const amount = t('home.plus', { amount: money(record.amount) });
  return {
    emoji: '💵',
    name,
    bigPurchase: false,
    at: record.receivedAt,
    amount,
    amountColor: 'text-emerald-600 dark:text-emerald-400',
    label: t('home.incomeLabel', {
      name,
      amount,
      when: formatExpenseTime(record.receivedAt, today, t, locale),
    }),
    deleteLabel: t('income.delete'),
  };
};

/**
 * Renders one expense or extra income in a list of them, under its day's
 * heading (BR-DSH-06): its icon, its name, the time it happened, its amount,
 * and an icon while it isn't synced (BR-OFF-04); see `rowContent` for what
 * each kind shows. Tapping it opens it to edit, and swiping it left deletes
 * it (BR-EXP-06). It reads as one button to screen readers, with a delete
 * action in place of the swipe (BR-NFR-07). Memoized, since the list
 * re-renders whenever a record changes.
 */
export const RecordRow = memo(function RecordRow({
  today,
  money,
  onPress,
  onDelete,
  first,
  last,
  ...listed
}: RecordRowProps) {
  const { t, i18n } = useTranslation();
  const { id, sync } = listed.record;
  const shown = rowContent(listed, today, money, t, i18n.language);
  const mark = sync === 'synced' ? null : syncMarks[sync];
  const swipe = useRef<SwipeControls | null>(null);

  return (
    <SwipeToDelete
      rowKey={id}
      controlsRef={swipe}
      onDelete={() => onDelete(id)}
      // Each row is a slice of its day's card: the first and last round its corners.
      className={`bg-gray-100 dark:bg-gray-900 ${first ? 'rounded-t-3xl' : ''} ${
        last ? 'rounded-b-3xl' : ''
      }`}
    >
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={
          mark ? t('home.withSync', { label: shown.label, status: t(mark.label) }) : shown.label
        }
        accessibilityHint={t('home.editHint')}
        accessibilityActions={[{ name: 'delete', label: shown.deleteLabel }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === 'delete') {
            onDelete(id);
          }
        }}
        onPress={() => {
          // A tap on an open row, or while another is open, only closes it.
          const open = swipe.current?.isOpen() ?? false;
          if (open) {
            swipe.current?.close();
          }
          if (!closeSwipedRow() && !open) {
            onPress(id);
          }
        }}
        className={`flex-row items-center gap-4 px-4 py-3 ${first ? 'pt-4' : ''} ${
          last ? 'pb-4' : ''
        }`}
      >
        <View className="h-11 w-11 items-center justify-center rounded-full bg-white dark:bg-gray-800">
          <Text className="text-xl">{shown.emoji}</Text>
        </View>
        <View className="flex-1 gap-0.5">
          <View className="flex-row items-center gap-2">
            <Text
              numberOfLines={1}
              className="flex-shrink text-base font-semibold text-black dark:text-white"
            >
              {shown.name}
            </Text>
            {shown.bigPurchase && (
              <View className="rounded-full bg-amber-100 px-2 py-0.5 dark:bg-amber-950">
                <Text className="text-xs font-medium text-amber-700 dark:text-amber-300">
                  {t('home.bigPurchase')}
                </Text>
              </View>
            )}
          </View>
          <View className="flex-row items-center gap-1.5">
            {/* The day's heading gives the date; screen readers still hear it with the row. */}
            <Text className="text-sm text-gray-500 dark:text-gray-400">
              {formatExpenseClock(shown.at, i18n.language)}
            </Text>
            {mark && <SymbolView name={mark.symbol} size={14} tintColor={mark.color} />}
          </View>
        </View>
        <Text className={`text-base font-semibold ${shown.amountColor}`}>{shown.amount}</Text>
      </PressableScale>
    </SwipeToDelete>
  );
});

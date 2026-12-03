import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';

import { CountingText } from '@/components/counting-text';
import { ringFillIn, ringMove } from '@/components/motion';
import { PeriodItemList } from '@/components/period-item-list';
import { ProgressRing } from '@/components/progress-ring';
import { repeatSummary } from '@/components/repeat-fields';
import { database } from '@/db/client';
import { reorderFixedExpenses } from '@/db/records';
import { usePeriodItems } from '@/db/use-period-items';
import { shareOfIncome } from '@/domain/calculations';
import { itemIcon } from '@/domain/emoji';
import { type CurrencyCode, formatMoney, type Minor } from '@/domain/money';
import { periodAmount } from '@/domain/repeat';

/**
 * Renders the sheet listing a period's fixed expenses (BR-INC-02), current
 * or past (BR-HIS-03): a ring of their total's share of the period's planned
 * income, then each item's icon and name, how it repeats, and what it comes
 * to in the period, counted as often as it is charged in it (BR-INC-07,
 * BR-CALC-11), then the period's total. Tapping an item opens its sheet,
 * and "Add", centered under them, opens an empty one. Dragging a row by its handle
 * reorders the items, saved at once (BR-INC-05). Changes apply to that
 * period only (BR-INC-03), and the list and today's numbers update straight
 * away.
 */
export default function PeriodFixedExpensesScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { items, currency } = usePeriodItems(id);
  if (!items) {
    return null;
  }
  const { period, fixedExpenses, incomes } = items;
  const total = fixedExpenses.reduce((sum, item) => sum + periodAmount(period, item), 0) as Minor;
  const income = incomes.reduce((sum, item) => sum + periodAmount(period, item), 0) as Minor;

  return (
    <PeriodItemList
      title={t('budget.fixedExpenses.title')}
      period={period}
      currency={currency}
      header={<IncomeShare total={total} income={income} currency={currency} />}
      rows={fixedExpenses.map((item) => ({
        id: item.id,
        // 💰 for one without an icon of its own (BR-INC-02).
        icon: itemIcon(item.icon),
        name: item.name,
        amount: periodAmount(period, item),
        detail: repeatSummary(t, item.repeat),
      }))}
      empty={t('fixedExpense.empty')}
      add={{
        label: t('fixedExpense.add'),
        accessibilityLabel: t('setup.fixedExpenses.add'),
        onPress: () => router.push(`/period/${period.id}/fixed-expense/new`),
      }}
      onOpen={(itemId) => router.push(`/period/${period.id}/fixed-expense/${itemId}`)}
      onReorder={(ids) => reorderFixedExpenses(database(), period.id, ids, Date.now())}
    />
  );
}

/** The arc's red, as the fixed expenses' part of home's summary bar (BR-DSH-03). */
const FIXED = { light: '#F87171', dark: '#EF4444' } as const;

/**
 * Renders the period's fixed expenses against its planned income
 * (BR-INC-02): a ring filled to their share of it, with their total, large
 * and bold, over the share, e.g. "¥100,000" over "33% of total income".
 * Without planned income the ring is empty and says so. The total counts up
 * from 0 each time the screen opens, then to each new value, and the ring fills and moves as home's do.
 */
function IncomeShare({
  total,
  income,
  currency,
}: {
  total: Minor;
  income: Minor;
  currency: CurrencyCode;
}) {
  const { t, i18n } = useTranslation();
  const money = (amount: number) => formatMoney(amount as Minor, currency, i18n.language);
  const share = shareOfIncome(total, income);
  const caption =
    share === null
      ? t('budget.fixedExpenses.noIncome')
      : t('budget.fixedExpenses.ofIncome', {
          share: new Intl.NumberFormat(i18n.language, {
            style: 'percent',
            maximumFractionDigits: 0,
          }).format(share),
        });
  return (
    <ProgressRing
      fill={share ?? 0}
      color={FIXED}
      accessibilityLabel={t('home.labelled', {
        label: t('budget.fixedExpenses.title'),
        value: `${money(total)}, ${caption}`,
      })}
    >
      <CountingText
        value={total}
        // Counts up from 0 each time the screen opens, finishing as the ring
        // fills, and to a new value as the ring moves to it.
        from={0}
        fromDuration={ringFillIn.duration}
        duration={ringMove.duration}
        format={money}
        numberOfLines={1}
        adjustsFontSizeToFit
        className="text-3xl font-bold text-black dark:text-white"
      />
      <Text className="text-center text-lg font-semibold text-gray-600 dark:text-gray-300">
        {caption}
      </Text>
    </ProgressRing>
  );
}

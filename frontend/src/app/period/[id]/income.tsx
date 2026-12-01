import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { PeriodItemList } from '@/components/period-item-list';
import { repeatSummary } from '@/components/repeat-fields';
import { database } from '@/db/client';
import { reorderIncomes } from '@/db/records';
import { usePeriodItems } from '@/db/use-period-items';
import { itemIcon } from '@/domain/emoji';
import { periodAmount } from '@/domain/repeat';

/**
 * Renders the sheet listing a period's planned income (BR-INC-01), current
 * or past (BR-HIS-03): each item's icon and name, how it repeats, and what it comes
 * to in the period, counted as often as it is paid in it (BR-INC-07,
 * BR-CALC-11), then the period's total.
 * Tapping an item opens its sheet, and "Add", centered under them, opens an
 * empty one. Dragging a row by its handle reorders the items, saved at once
 * (BR-INC-05). Changes apply to that period only (BR-INC-03), and the list
 * and today's numbers update straight away.
 */
export default function PeriodIncomeScreen() {
  const { t } = useTranslation();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const { items, currency } = usePeriodItems(id);
  if (!items) {
    return null;
  }
  const { period, incomes } = items;

  return (
    <PeriodItemList
      title={t('budget.income.title')}
      period={period}
      currency={currency}
      rows={incomes.map((item) => ({
        id: item.id,
        // 💰 for one without an icon of its own (BR-INC-01).
        icon: itemIcon(item.icon),
        name: item.name,
        amount: periodAmount(period, item),
        detail: repeatSummary(t, item.repeat),
      }))}
      empty={t('plannedIncome.empty')}
      add={{
        label: t('plannedIncome.add'),
        accessibilityLabel: t('setup.income.add'),
        onPress: () => router.push(`/period/${period.id}/planned-income/new`),
      }}
      onOpen={(itemId) => router.push(`/period/${period.id}/planned-income/${itemId}`)}
      onReorder={(ids) => reorderIncomes(database(), period.id, ids, Date.now())}
    />
  );
}

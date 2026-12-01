import { useLocalSearchParams, useRouter } from 'expo-router';
import { useTranslation } from 'react-i18next';

import { PeriodItemList } from '@/components/period-item-list';
import { repeatSummary } from '@/components/repeat-fields';
import { database } from '@/db/client';
import { reorderFixedExpenses } from '@/db/records';
import { usePeriodItems } from '@/db/use-period-items';
import { itemIcon } from '@/domain/emoji';
import { periodAmount } from '@/domain/repeat';

/**
 * Renders the sheet listing a period's fixed expenses (BR-INC-02), current
 * or past (BR-HIS-03): each item's icon and name, how it repeats, and what it comes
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
  const { period, fixedExpenses } = items;

  return (
    <PeriodItemList
      title={t('budget.fixedExpenses.title')}
      period={period}
      currency={currency}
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

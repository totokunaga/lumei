import { useLocalSearchParams } from 'expo-router';

import { PeriodItemList } from '@/components/period-item-list';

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
  const { id } = useLocalSearchParams<{ id: string }>();
  return <PeriodItemList kind="fixedExpense" periodId={id} />;
}

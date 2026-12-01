import { useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

import { PeriodItemForm } from '@/components/period-item-form';
import { database } from '@/db/client';
import { readFixedExpense, readPeriod } from '@/db/records';

/**
 * Renders the sheet that edits or deletes a fixed expense (BR-INC-02,
 * BR-INC-07), opened by tapping it in the period's list. It shows nothing
 * for an item that no longer exists, e.g. one another device deleted.
 */
export default function EditFixedExpenseScreen() {
  const { itemId } = useLocalSearchParams<{ itemId: string }>();
  // Read once: the form edits the item as it was when the sheet opened.
  const { item, period } = useMemo(() => {
    const db = database();
    const stored = readFixedExpense(db, itemId);
    return { item: stored, period: stored && readPeriod(db, stored.periodId) };
  }, [itemId]);
  return item && period ? <PeriodItemForm kind="fixedExpense" period={period} item={item} /> : null;
}

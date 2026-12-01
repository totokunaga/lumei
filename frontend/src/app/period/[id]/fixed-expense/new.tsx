import { useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

import { PeriodItemForm } from '@/components/period-item-form';
import { database } from '@/db/client';
import { readPeriod } from '@/db/records';

/**
 * Renders the sheet that adds a fixed expense to a period (BR-INC-02),
 * opened from the period's list of fixed expenses. It shows nothing for a
 * period that no longer exists.
 */
export default function NewFixedExpenseScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const period = useMemo(() => readPeriod(database(), id), [id]);
  return period ? <PeriodItemForm kind="fixedExpense" period={period} /> : null;
}

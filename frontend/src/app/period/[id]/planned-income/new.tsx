import { useLocalSearchParams } from 'expo-router';
import { useMemo } from 'react';

import { PeriodItemForm } from '@/components/period-item-form';
import { database } from '@/db/client';
import { readPeriod } from '@/db/records';

/**
 * Renders the sheet that adds a planned income item to a period
 * (BR-INC-01), opened from the period's list of planned income. It shows
 * nothing for a period that no longer exists.
 */
export default function NewPlannedIncomeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const period = useMemo(() => readPeriod(database(), id), [id]);
  return period ? <PeriodItemForm kind="income" period={period} /> : null;
}

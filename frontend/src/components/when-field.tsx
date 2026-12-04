import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';

import { database } from '@/db/client';
import { readAccount, readFirstPeriodStart } from '@/db/records';
import { dateParts, type IsoDate, localToday } from '@/domain/date';
import { clampSpentAt } from '@/domain/expense';
import type { CurrencyCode } from '@/domain/money';

import { DateTimeField } from './date-time-field';

/**
 * Reads, once as a record's sheet opens, what its fields keep to: the
 * account's currency, which decides the amount's decimals (BR-EXP-08), and
 * the first period's start, before which nothing can be dated (BR-EXP-02).
 * @returns The currency, and the earliest date: today before any period.
 */
export const useSheetBounds = (): { currency: CurrencyCode; earliest: IsoDate } =>
  useMemo(() => {
    const db = database();
    return {
      currency: readAccount(db).currency,
      earliest: readFirstPeriodStart(db) ?? localToday(),
    };
  }, []);

/** Props of `WhenField`. */
interface WhenFieldProps {
  /** When it happened, in milliseconds since the epoch. */
  value: number;
  onChange: (value: number) => void;
  /** The earliest date it can have, from `useSheetBounds`. */
  earliest: IsoDate;
  /** The row's own look, e.g. a rounded card or a line above it. */
  className: string;
}

/**
 * Renders a record's "When" row: its label, and the date and time it
 * happened, which can move back, but not later than now nor before
 * `earliest` (BR-EXP-02).
 */
export function WhenField({ value, onChange, earliest, className }: WhenFieldProps) {
  const { t } = useTranslation();
  const { year, month, day } = dateParts(earliest);
  return (
    <View className={`flex-row items-center justify-between gap-4 px-5 py-3 ${className}`}>
      <Text className="text-base font-medium text-black dark:text-white">{t('expense.when')}</Text>
      <DateTimeField
        label={t('expense.when')}
        value={value}
        onChange={(chosen) => onChange(clampSpentAt(chosen, Date.now(), earliest))}
        min={new Date(year, month - 1, day)}
        max={new Date()}
      />
    </View>
  );
}

import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Animated, { FadeOut, ReduceMotion } from 'react-native-reanimated';
import { z } from 'zod';

import { dateParts, type IsoDate, localToday } from '@/domain/date';
import { type CurrencyCode, formatMoney, type Minor } from '@/domain/money';
import type { Period } from '@/domain/period';
import {
  chargesIn,
  parseRepeat,
  type Repeat,
  REPEAT_UNITS,
  type RepeatUnit,
} from '@/domain/repeat';

import { DateTimeField } from './date-time-field';
import { riseIn } from './motion';
import { SelectRow } from './select-row';
import { TextField } from './text-field';

/** An item's repeat as typed in its fields (BR-INC-07): the N stays text until it is saved. */
export interface RepeatDraft {
  /** `'none'` for once a period, or the unit of "every N units". */
  unit: 'none' | RepeatUnit;
  /** The N of "every N units", as typed. */
  every: string;
  /** The first charge. */
  from: IsoDate;
}

/** The shape of a `RepeatDraft`, for a form's Zod schema; `readRepeat` decides whether it is valid. */
export const repeatDraftSchema = z.object({
  unit: z.enum(['none', ...REPEAT_UNITS]),
  every: z.string(),
  from: z.string(),
});

/**
 * Fills a repeat's fields from a stored repeat, or with none.
 * @param from The first charge to offer when the user picks a repeat, e.g.
 *   from `defaultFirstCharge`.
 * @returns The draft: "Once a period" with an N of 1 and `from` for no repeat.
 */
export const repeatDraft = (repeat: Repeat | null, from: IsoDate): RepeatDraft => ({
  unit: repeat?.unit ?? 'none',
  every: String(repeat?.every ?? 1),
  from: repeat?.from ?? from,
});

/**
 * Reads a repeat as typed (BR-INC-07).
 * @returns The repeat, or null for once a period, and for an N that isn't a
 *   whole number from 1 to 99.
 */
export const readRepeat = (draft: RepeatDraft): Repeat | null =>
  parseRepeat(
    /^\d+$/.test(draft.every.trim()) ? Number(draft.every) : null,
    draft.unit,
    draft.from,
  );

/**
 * Checks whether a draft repeats but can't be saved: an N that isn't a whole
 * number from 1 to 99 (BR-INC-07).
 * @returns True for a repeating draft with no valid N; false for "Once a period".
 */
export const isInvalidRepeat = (draft: RepeatDraft): boolean =>
  draft.unit !== 'none' && readRepeat(draft) === null;

/**
 * Says how a repeat repeats, for a line under an item's name (BR-INC-07).
 * @returns e.g. "Weekly" for every week, "Every 2 weeks" for more, or null
 *   for once a period.
 */
export const repeatSummary = (t: TFunction, repeat: Repeat | null): string | null =>
  !repeat
    ? null
    : repeat.every === 1
      ? t(`setup.items.repeat.${repeat.unit}`)
      : t(`setup.items.repeat.everyCount.${repeat.unit}`, { count: repeat.every });

/**
 * What a repeat's first date and an empty period are called: an income
 * item's payments (BR-INC-01), or a fixed expense's charges (BR-INC-02).
 */
const COUNTED = {
  payments: { from: 'setup.items.repeat.firstPayment', none: 'setup.items.repeat.notPaid' },
  charges: { from: 'setup.items.repeat.from', none: 'setup.items.repeat.none' },
} as const;

/** Props of `RepeatFields`. */
interface RepeatFieldsProps {
  value: RepeatDraft;
  onChange: (draft: RepeatDraft) => void;
  /** One charge, in minor units, for what the period's charges come to. */
  amount: Minor;
  /** The period the item is for, whose payments or charges the hint counts. */
  period: Period;
  currency: CurrencyCode;
  /** Whether the item is paid, as income is, or charged, as a fixed expense is. */
  counts: keyof typeof COUNTED;
  /** Shows the N in the error color. */
  invalid: boolean;
  /** Says which item the N belongs to where several share a screen, e.g. "Item 2 of 3" (BR-NFR-07). */
  accessibilityHint?: string;
}

/**
 * Renders an item's repeat (BR-INC-07): "Repeats", with "Once a period" or a
 * unit, and for a repeating one its N, e.g. "Every 2 weeks", its first
 * payment or charge, and how often it is paid or charged in the period with
 * what that comes to, e.g. "4 times this period: ¥2,000" (BR-CALC-11).
 */
export function RepeatFields({
  value,
  onChange,
  amount,
  period,
  currency,
  counts,
  invalid,
  accessibilityHint,
}: RepeatFieldsProps) {
  const { t, i18n } = useTranslation();
  const texts = COUNTED[counts];
  const repeat = readRepeat(value);
  const charges = repeat && chargesIn(period, repeat);

  return (
    <>
      <SelectRow
        label={t('setup.items.repeat.label')}
        value={value.unit}
        onChange={(unit) => onChange({ ...value, unit })}
        options={[
          { value: 'none', label: t('setup.items.repeat.once') },
          ...REPEAT_UNITS.map((unit) => ({
            value: unit,
            label: t(`setup.items.repeat.${unit}`),
          })),
        ]}
      />
      {value.unit !== 'none' && (
        <Animated.View
          entering={riseIn()}
          exiting={FadeOut.duration(150).reduceMotion(ReduceMotion.System)}
          className="gap-2"
        >
          <View className="min-h-14 flex-row items-center justify-between gap-3 rounded-2xl bg-gray-100 py-1 pl-4 pr-2 dark:bg-gray-900">
            <Text className="text-base font-medium text-gray-500 dark:text-gray-400">
              {t('setup.items.repeat.every')}
            </Text>
            <View className="flex-row items-center gap-2">
              <TextField
                fontSize={18}
                accessibilityLabel={t('setup.items.repeat.interval')}
                accessibilityHint={accessibilityHint}
                value={value.every}
                onChangeText={(every) => onChange({ ...value, every })}
                keyboardType="number-pad"
                maxLength={2}
                className={`min-h-11 w-16 rounded-xl border-2 bg-white text-center text-black dark:bg-gray-800 dark:text-white ${
                  invalid ? 'border-red-500' : 'border-transparent'
                }`}
              />
              <Text className="pr-2 text-base text-black dark:text-white">
                {t(`setup.items.repeat.unit.${value.unit}`, { count: repeat?.every ?? 1 })}
              </Text>
            </View>
          </View>
          <View className="min-h-14 flex-row items-center justify-between gap-3 rounded-2xl bg-gray-100 py-1 pl-4 pr-2 dark:bg-gray-900">
            <Text className="text-base font-medium text-gray-500 dark:text-gray-400">
              {t(texts.from)}
            </Text>
            <DateTimeField
              mode="date"
              label={t(texts.from)}
              value={noonOf(value.from)}
              onChange={(moment) => onChange({ ...value, from: localToday(new Date(moment)) })}
            />
          </View>
          {charges !== null && (
            <Text className="px-1 text-sm text-gray-500 dark:text-gray-400">
              {charges === 0
                ? t(texts.none)
                : t('setup.items.repeat.charges', {
                    count: charges,
                    amount: formatMoney(amount * charges, currency, i18n.language),
                  })}
            </Text>
          )}
        </Animated.View>
      )}
    </>
  );
}

/**
 * Converts a date to noon of that day in the device's time zone, for a date
 * picker: noon is the same day whatever a daylight-saving change does.
 * @returns Milliseconds since the epoch.
 */
const noonOf = (date: IsoDate): number => {
  const { year, month, day } = dateParts(date);
  return new Date(year, month - 1, day, 12).getTime();
};

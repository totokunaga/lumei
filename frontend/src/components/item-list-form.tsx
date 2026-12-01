import { zodResolver } from '@hookform/resolvers/zod';
import { SymbolView } from 'expo-symbols';
import { useMemo, useState } from 'react';
import { type Control, Controller, useFieldArray, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import Animated, { FadeOut, ReduceMotion } from 'react-native-reanimated';
import { z } from 'zod';

import { moveItem } from '@/domain/category';
import { dateParts, type IsoDate, localToday } from '@/domain/date';
import {
  amountToText,
  type CurrencyCode,
  formatAmountText,
  formatMoney,
  type Minor,
  parseAmount,
} from '@/domain/money';
import { inPeriod, type Period } from '@/domain/period';
import {
  chargesIn,
  parseRepeat,
  type Repeat,
  REPEAT_UNITS,
  type RepeatUnit,
} from '@/domain/repeat';

import { AmountInput } from './amount-input';
import { CountingText } from './counting-text';
import { DateTimeField } from './date-time-field';
import { listLayout, riseIn } from './motion';
import { PressableScale } from './pressable-scale';
import { ReorderableList } from './reorderable-list';
import { SelectRow } from './select-row';
import { SetupStep } from './setup-step';
import { TextField } from './text-field';
import { ErrorText } from './error-text';

/**
 * An item as the form returns it: amounts in minor units, an empty note as
 * null. `id` is the stored item's, kept through the form; unset for an item
 * added in it.
 */
export interface ListItem {
  id?: string;
  name: string;
  amount: Minor;
  note: string | null;
  /** Its repeat, only with `repeats` (BR-INC-07): null for once in each period. */
  repeat?: Repeat | null;
}

/** Props of `ItemListForm`. */
interface ItemListFormProps {
  title: string;
  description: string;
  addLabel: string;
  /** An example name for the first row, e.g. "Salary". */
  placeholder: string;
  /** Adds an optional note to each item, as fixed expenses have (BR-INC-02). */
  withNote: boolean;
  /**
   * Adds a repeat to each item, as fixed expenses have (BR-INC-07), counting
   * each item as often as it is charged in `period`, the period the items
   * are for. A new repeat's first charge is `today` when the period contains
   * it, and the period's first day otherwise.
   */
  repeats?: { period: Period; today: IsoDate };
  currency: CurrencyCode;
  initial: ListItem[];
  onSubmit: (items: ListItem[]) => void;
  /** Offers "Skip for now", as setup does; see `SetupStep`. */
  onSkip?: () => void;
  /** Opened from the confirm step to change the items; see `SetupStep`. */
  editing?: boolean;
  /** The primary button's label, e.g. "Save"; see `SetupStep`. */
  continueLabel?: string;
  /** Shows a close button; see `SetupStep`. */
  onClose?: () => void;
}

/** A row as typed: every field is text until the form is submitted. */
interface Row {
  /** The stored item's ID; empty for a row added in the form. */
  id: string;
  name: string;
  amount: string;
  note: string;
  /** `'none'` for once a period, or the unit of "every N units" (BR-INC-07). */
  repeat: 'none' | RepeatUnit;
  /** The N of "every N units". */
  every: string;
  /** The first charge; empty without `repeats`. */
  from: IsoDate;
}

const emptyRow: Row = {
  id: '',
  name: '',
  amount: '',
  note: '',
  repeat: 'none',
  every: '1',
  from: '',
};

/**
 * Checks whether a row has nothing typed in it, so it can be left out rather
 * than rejected: the form always offers one row to fill in.
 * @returns True if every field is blank.
 */
const isBlank = (row: Row): boolean => !row.name.trim() && !row.amount.trim() && !row.note.trim();

/**
 * Reads a row's repeat as typed (BR-INC-07).
 * @returns The repeat, or null for once a period, and for an N that isn't a
 *   whole number from 1 to 99.
 */
const readRepeat = (row: Row): Repeat | null =>
  parseRepeat(/^\d+$/.test(row.every.trim()) ? Number(row.every) : null, row.repeat, row.from);

/**
 * Builds the form's validation: each row that isn't blank needs a name and an
 * amount the currency allows, where 0 is allowed (BR-EXP-08, BR-INC-04), and
 * a repeating one an N from 1 to 99 (BR-INC-07). The messages are
 * translation keys under `setup.errors`.
 * @returns A Zod schema for the form's values.
 */
const formSchema = (currency: CurrencyCode) =>
  z.object({
    items: z.array(
      z
        .object({
          id: z.string(),
          name: z.string(),
          amount: z.string(),
          note: z.string(),
          repeat: z.enum(['none', ...REPEAT_UNITS]),
          every: z.string(),
          from: z.string(),
        })
        .superRefine((row, ctx) => {
          if (isBlank(row)) {
            return;
          }
          if (!row.name.trim()) {
            ctx.addIssue({ code: 'custom', path: ['name'], message: 'nameRequired' });
          }
          if (parseAmount(row.amount, currency, { allowZero: true }) === null) {
            ctx.addIssue({ code: 'custom', path: ['amount'], message: 'invalidAmount' });
          }
          if (row.repeat !== 'none' && readRepeat(row) === null) {
            ctx.addIssue({ code: 'custom', path: ['every'], message: 'invalidRepeatEvery' });
          }
        }),
    ),
  });

/**
 * Renders a setup step that edits a list of named amounts, e.g. income or
 * fixed expenses (BR-INC-01, BR-INC-02): one card per item with a name, an
 * amount, and optionally a note and a repeat (BR-INC-07), a button to add
 * another, a remove button per item, and the running total, each repeating
 * item as often as it is charged in the period. Cards slide in when added and fade out when
 * removed. With two items or more, "Reorder" turns the cards into rows the
 * user drags into a new order, and "Done" turns them back (BR-INC-05).
 * Continuing returns the filled-in items in the order shown; blank rows are
 * dropped.
 */
export function ItemListForm({
  title,
  description,
  addLabel,
  placeholder,
  withNote,
  repeats,
  currency,
  initial,
  onSubmit,
  onSkip,
  editing,
  continueLabel,
  onClose,
}: ItemListFormProps) {
  const { t, i18n } = useTranslation();
  const schema = useMemo(() => formSchema(currency), [currency]);
  const firstCharge = !repeats
    ? ''
    : inPeriod(repeats.period, repeats.today)
      ? repeats.today
      : repeats.period.start;
  const blankRow: Row = { ...emptyRow, from: firstCharge };
  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<{ items: Row[] }>({
    resolver: zodResolver(schema),
    defaultValues: {
      items:
        initial.length > 0
          ? initial.map((item) => ({
              id: item.id ?? '',
              name: item.name,
              amount: amountToText(item.amount, currency),
              note: item.note ?? '',
              repeat: item.repeat?.unit ?? 'none',
              every: String(item.repeat?.every ?? 1),
              from: item.repeat?.from ?? firstCharge,
            }))
          : [blankRow],
    },
  });
  const { fields, append, remove, move } = useFieldArray({ control, name: 'items' });
  const rows = useWatch({ control, name: 'items' });
  // Whether the items show as rows to drag into a new order (BR-INC-05).
  const [ordering, setOrdering] = useState(false);
  const reordering = ordering && fields.length > 1;

  /** Moves the rows into the order of `ids`, the form's own row IDs, one move at a time. */
  const reorder = (ids: string[]) => {
    let current = fields.map((field) => field.id);
    ids.forEach((id, to) => {
      const from = current.indexOf(id);
      if (from !== -1 && from !== to) {
        move(from, to);
        current = moveItem(current, from, to);
      }
    });
  };
  /** Names a row while reordering: its name, or "Unnamed item" before it has one. */
  const rowName = (index: number) => rows[index]?.name.trim() || t('setup.items.unnamed');

  // Each repeating item as often as it is charged in the period (BR-CALC-11).
  const total = rows.reduce(
    (sum, row) =>
      sum +
      (parseAmount(row.amount, currency, { allowZero: true }) ?? 0) *
        (repeats ? chargesIn(repeats.period, readRepeat(row)) : 1),
    0,
  );
  const example = amountToText(CURRENCY_EXAMPLE, currency);
  const exampleText = formatAmountText(example, i18n.language);

  const submit = handleSubmit(({ items }) =>
    onSubmit(
      items
        .filter((row) => !isBlank(row))
        .map((row) => ({
          ...(row.id ? { id: row.id } : {}),
          name: row.name.trim(),
          amount: parseAmount(row.amount, currency, { allowZero: true }) ?? 0,
          note: row.note.trim() || null,
          ...(repeats ? { repeat: readRepeat(row) } : {}),
        })),
    ),
  );

  return (
    <SetupStep
      title={title}
      description={description}
      onContinue={() => void submit()}
      onSkip={onSkip}
      editing={editing}
      continueLabel={continueLabel}
      onClose={onClose}
      footer={
        <CountingText
          value={total}
          format={(amount) =>
            t('setup.items.total', { amount: formatMoney(amount, currency, i18n.language) })
          }
          className="pb-1 text-center text-base font-semibold text-gray-500 dark:text-gray-400"
        />
      }
    >
      {fields.length > 1 && (
        <View className="flex-row items-center justify-between gap-4">
          <Text className="flex-shrink text-sm text-gray-500 dark:text-gray-400">
            {reordering ? t('setup.items.reorderHint') : ''}
          </Text>
          <PressableScale
            accessibilityRole="button"
            onPress={() => setOrdering(!reordering)}
            className="min-h-11 items-center justify-center px-1"
          >
            <Text className="text-base font-semibold text-emerald-600 dark:text-emerald-400">
              {reordering ? t('setup.items.reorderDone') : t('setup.items.reorder')}
            </Text>
          </PressableScale>
        </View>
      )}

      {reordering && (
        <ReorderableList
          items={fields.map((field, index) => ({ id: field.id, index }))}
          itemLabel={(item) => rowName(item.index)}
          onReorder={reorder}
          renderItem={(item) => (
            <>
              <Text
                numberOfLines={1}
                className="flex-1 text-base font-semibold text-black dark:text-white"
              >
                {rowName(item.index)}
              </Text>
              <Text className="text-base text-gray-500 dark:text-gray-400">
                {formatMoney(
                  parseAmount(rows[item.index]?.amount ?? '', currency, { allowZero: true }) ?? 0,
                  currency,
                  i18n.language,
                )}
              </Text>
            </>
          )}
        />
      )}

      {!reordering &&
        fields.map((field, index) => (
          <Animated.View
            key={field.id}
            entering={riseIn()}
            exiting={FadeOut.duration(150).reduceMotion(ReduceMotion.System)}
            layout={listLayout}
            className="gap-2 rounded-3xl bg-gray-50 p-3 dark:bg-gray-950"
          >
            <View className="flex-row items-center gap-2">
              <Controller
                control={control}
                name={`items.${index}.name`}
                render={({ field: { value, onChange, onBlur }, fieldState }) => (
                  <TextField
                    fontSize={18}
                    accessibilityLabel={t('setup.items.name')}
                    // Which row's field this is, as every row's fields share their names (BR-NFR-07).
                    accessibilityHint={t('setup.items.position', {
                      n: index + 1,
                      count: fields.length,
                    })}
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    placeholder={index === 0 ? placeholder : t('setup.items.name')}
                    placeholderTextColor="#9CA3AF"
                    className={`min-h-14 flex-1 rounded-2xl border-2 bg-gray-100 px-4 text-black dark:bg-gray-900 dark:text-white ${
                      fieldState.error ? 'border-red-500' : 'border-transparent'
                    }`}
                  />
                )}
              />
              <PressableScale
                accessibilityRole="button"
                accessibilityLabel={
                  rows[index]?.name.trim()
                    ? t('setup.items.remove', { name: rows[index].name.trim() })
                    : t('setup.items.removeUnnamed')
                }
                onPress={() => remove(index)}
                className="h-11 w-11 items-center justify-center"
              >
                <SymbolView
                  name={{ ios: 'minus.circle.fill', android: 'remove_circle' }}
                  size={24}
                  tintColor="#9CA3AF"
                />
              </PressableScale>
            </View>
            <Controller
              control={control}
              name={`items.${index}.amount`}
              render={({ field: { value, onChange, onBlur }, fieldState }) => (
                <AmountInput
                  accessibilityLabel={t('setup.items.amount')}
                  accessibilityHint={t('setup.items.position', {
                    n: index + 1,
                    count: fields.length,
                  })}
                  currency={currency}
                  locale={i18n.language}
                  value={value}
                  onChangeText={onChange}
                  onBlur={onBlur}
                  placeholder={example}
                  invalid={!!fieldState.error}
                />
              )}
            />
            {withNote && (
              <Controller
                control={control}
                name={`items.${index}.note`}
                render={({ field: { value, onChange, onBlur } }) => (
                  <TextField
                    accessibilityLabel={t('setup.items.note')}
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    placeholder={t('setup.items.note')}
                    placeholderTextColor="#9CA3AF"
                    className="min-h-12 rounded-2xl bg-gray-100 px-4 text-black dark:bg-gray-900 dark:text-white"
                  />
                )}
              />
            )}
            {repeats && rows[index] && (
              <RepeatFields
                control={control}
                index={index}
                count={fields.length}
                row={rows[index]}
                period={repeats.period}
                currency={currency}
                invalid={!!errors.items?.[index]?.every}
              />
            )}
            {rowError(errors.items?.[index]) && (
              <ErrorText className="px-1 text-sm text-red-500">
                {t(`setup.errors.${rowError(errors.items?.[index])!}`, { example: exampleText })}
              </ErrorText>
            )}
          </Animated.View>
        ))}

      {!reordering && (
        <PressableScale
          accessibilityRole="button"
          onPress={() => append(blankRow)}
          className="min-h-14 flex-row items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-gray-300 dark:border-gray-700"
        >
          <SymbolView name={{ ios: 'plus', android: 'add' }} size={18} tintColor="#10B981" />
          <Text className="text-base font-semibold text-emerald-600 dark:text-emerald-400">
            {addLabel}
          </Text>
        </PressableScale>
      )}
    </SetupStep>
  );
}

/** Props of `RepeatFields`. */
interface RepeatFieldsProps {
  control: Control<{ items: Row[] }>;
  /** The row's place in the list, from 0. */
  index: number;
  /** How many rows the list has. */
  count: number;
  row: Row;
  period: Period;
  currency: CurrencyCode;
  /** Shows the N in the error color. */
  invalid: boolean;
}

/**
 * Renders a fixed expense's repeat in its card (BR-INC-07): "Repeats", with
 * "Once a period" or a unit, and for a repeating one its N, e.g. "Every 2
 * weeks", its first charge, and how often it is charged in the period with
 * what that comes to, e.g. "4 times this period: ¥2,000" (BR-CALC-11).
 */
function RepeatFields({
  control,
  index,
  count,
  row,
  period,
  currency,
  invalid,
}: RepeatFieldsProps) {
  const { t, i18n } = useTranslation();
  const repeat = readRepeat(row);
  const charges = repeat && chargesIn(period, repeat);
  const amount = parseAmount(row.amount, currency, { allowZero: true }) ?? 0;

  return (
    <>
      <Controller
        control={control}
        name={`items.${index}.repeat`}
        render={({ field: { value, onChange } }) => (
          <SelectRow
            label={t('setup.items.repeat.label')}
            value={value}
            onChange={onChange}
            options={[
              { value: 'none', label: t('setup.items.repeat.once') },
              ...REPEAT_UNITS.map((unit) => ({
                value: unit,
                label: t(`setup.items.repeat.${unit}`),
              })),
            ]}
          />
        )}
      />
      {row.repeat !== 'none' && (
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
              <Controller
                control={control}
                name={`items.${index}.every`}
                render={({ field: { value, onChange, onBlur } }) => (
                  <TextField
                    fontSize={18}
                    accessibilityLabel={t('setup.items.repeat.interval')}
                    accessibilityHint={t('setup.items.position', { n: index + 1, count })}
                    value={value}
                    onChangeText={onChange}
                    onBlur={onBlur}
                    keyboardType="number-pad"
                    maxLength={2}
                    className={`min-h-11 w-16 rounded-xl border-2 bg-white text-center text-black dark:bg-gray-800 dark:text-white ${
                      invalid ? 'border-red-500' : 'border-transparent'
                    }`}
                  />
                )}
              />
              <Text className="pr-2 text-base text-black dark:text-white">
                {t(`setup.items.repeat.unit.${row.repeat}`, { count: repeat?.every ?? 1 })}
              </Text>
            </View>
          </View>
          <View className="min-h-14 flex-row items-center justify-between gap-3 rounded-2xl bg-gray-100 py-1 pl-4 pr-2 dark:bg-gray-900">
            <Text className="text-base font-medium text-gray-500 dark:text-gray-400">
              {t('setup.items.repeat.from')}
            </Text>
            <Controller
              control={control}
              name={`items.${index}.from`}
              render={({ field: { value, onChange } }) => (
                <DateTimeField
                  mode="date"
                  label={t('setup.items.repeat.from')}
                  value={noonOf(value)}
                  onChange={(moment) => onChange(localToday(new Date(moment)))}
                />
              )}
            />
          </View>
          {charges !== null && (
            <Text className="px-1 text-sm text-gray-500 dark:text-gray-400">
              {charges === 0
                ? t('setup.items.repeat.none')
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

/** A message shown under a row, as a key under `setup.errors`. */
type RowError = 'nameRequired' | 'invalidAmount' | 'invalidRepeatEvery';

/**
 * Picks the message to show under a row: the name's first, then the
 * amount's, then the repeat's.
 * @returns A key under `setup.errors`, or undefined when the row is valid.
 */
const rowError = (
  error:
    | { name?: { message?: string }; amount?: { message?: string }; every?: { message?: string } }
    | undefined,
): RowError | undefined =>
  (error?.name?.message ?? error?.amount?.message ?? error?.every?.message) as RowError | undefined;

/** The example amount in error messages and placeholders, in minor units: 1234.56 or ¥123,456. */
const CURRENCY_EXAMPLE: Minor = 123_456;

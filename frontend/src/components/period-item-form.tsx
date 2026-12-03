import { zodResolver } from '@hookform/resolvers/zod';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Controller, useController, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { type Database, database } from '@/db/client';
import { newId } from '@/db/ids';
import {
  addFixedExpense,
  addIncome,
  type PeriodItemFields,
  readSettings,
  type StoredPeriodItem,
  updateFixedExpense,
  updateIncome,
} from '@/db/records';
import { localToday } from '@/domain/date';
import { DEFAULT_ITEM_ICON } from '@/domain/emoji';
import { amountToText, type CurrencyCode, parseAmount } from '@/domain/money';
import type { Period } from '@/domain/period';
import { defaultFirstCharge } from '@/domain/repeat';

import { deleteFixedExpenseWithUndo, deletePlannedIncomeWithUndo } from './delete-expense';
import { EmojiField } from './emoji-field';
import { ErrorText } from './error-text';
import { RecordSheet } from './record-sheet';
import {
  isInvalidRepeat,
  readRepeat,
  type RepeatDraft,
  repeatDraft,
  repeatDraftSchema,
  RepeatFields,
} from './repeat-fields';
import { TextField } from './text-field';

/**
 * What differs between the kinds of a period's items the sheet edits: its
 * texts, what its repeat counts, and how it is saved and deleted.
 */
const KINDS = {
  income: {
    title: 'plannedIncome.title',
    editTitle: 'plannedIncome.editTitle',
    placeholder: 'setup.income.placeholder',
    invalidAmount: 'plannedIncome.invalidAmount',
    failed: 'plannedIncome.failed',
    delete: 'plannedIncome.delete',
    deleted: 'undo.plannedIncomeDeleted',
    repeats: 'payments',
    add: addIncome,
    update: updateIncome,
    deleteWithUndo: deletePlannedIncomeWithUndo,
  },
  fixedExpense: {
    title: 'fixedExpense.title',
    editTitle: 'fixedExpense.editTitle',
    placeholder: 'setup.fixedExpenses.placeholder',
    invalidAmount: 'fixedExpense.invalidAmount',
    failed: 'fixedExpense.failed',
    delete: 'fixedExpense.delete',
    deleted: 'undo.fixedExpenseDeleted',
    repeats: 'charges',
    add: addFixedExpense,
    update: updateFixedExpense,
    deleteWithUndo: deleteFixedExpenseWithUndo,
  },
} as const satisfies Record<
  string,
  {
    /** Translation keys, e.g. `plannedIncome.title`. */
    title: string;
    editTitle: string;
    placeholder: string;
    invalidAmount: string;
    failed: string;
    delete: string;
    /** What the undo banner says. */
    deleted: string;
    repeats: 'payments' | 'charges';
    add: (db: Database, periodId: string, item: PeriodItemFields, id: string, now: number) => void;
    update: (db: Database, id: string, item: PeriodItemFields, now: number) => void;
    deleteWithUndo: (id: string, message: string) => boolean;
  }
>;

/** A kind of a period's item the sheet edits: planned income or a fixed expense. */
export type PeriodItemKind = keyof typeof KINDS;

/**
 * The form as typed: the amount and the repeat's N stay text until they are
 * saved, and the icon is `''` while it shows the default 💰.
 */
interface Values {
  icon: string;
  amount: string;
  name: string;
  note: string;
  repeat: RepeatDraft;
}

/**
 * Builds the form's validation: an amount the currency allows, where 0 is
 * allowed (BR-EXP-08, BR-INC-04), a name (BR-INC-01, BR-INC-02), and for a
 * repeating item an N from 1 to 99 (BR-INC-07).
 * @returns A Zod schema for the form's values.
 */
const formSchema = (currency: CurrencyCode) =>
  z.object({
    amount: z.string().refine((text) => parseAmount(text, currency, { allowZero: true }) !== null),
    name: z.string().refine((text) => text.trim() !== ''),
    icon: z.string(),
    note: z.string(),
    repeat: repeatDraftSchema.refine((draft) => !isInvalidRepeat(draft)),
  });

/** Props of `PeriodItemForm`. */
interface PeriodItemFormProps {
  kind: PeriodItemKind;
  /** The period the item belongs to. */
  period: Period & { id: string };
  /** The item to edit; omitted to add one to the period. */
  item?: StoredPeriodItem;
}

/**
 * Renders the sheet that adds a planned income item or fixed expense to a
 * period, or edits one when given `item` (BR-INC-01, BR-INC-02): from the
 * top, the amount as large bold text, where 0 is allowed (BR-INC-04), then
 * its icon, one emoji that shows 💰 while none is chosen, beside the name,
 * an optional note in a taller field, and the repeat with how often it is paid or
 * charged in the period (BR-INC-07). A new one opens with the amount focused
 * and comes last in the period's list. Saving changes only that period
 * (BR-INC-03), with a success haptic, and closes the sheet. Deleting closes
 * the sheet and offers to undo for a few seconds.
 */
export function PeriodItemForm({ kind, period, item }: PeriodItemFormProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  const config = KINDS[kind];

  // Read once, as the sheet opens.
  const { currency, firstCharge } = useMemo(
    () => ({
      currency: (readSettings(database())?.currency ?? 'USD') as CurrencyCode,
      firstCharge: defaultFirstCharge(period, localToday()),
    }),
    [period],
  );
  const schema = useMemo(() => formSchema(currency), [currency]);
  const { control, handleSubmit } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: {
      icon: item?.icon ?? '',
      amount: item ? amountToText(item.amount, currency) : '',
      name: item?.name ?? '',
      note: item?.note ?? '',
      repeat: repeatDraft(item?.repeat ?? null, firstCharge),
    },
  });
  const { field: amountField } = useController({ control, name: 'amount' });
  const amount = amountField.value;
  const [icon, name, note, repeat] = useWatch({
    control,
    name: ['icon', 'name', 'note', 'repeat'],
  });
  // The schema decides both whether the item can be saved and which fields to flag.
  const issues = schema.safeParse({ icon, amount, name, note, repeat }).error?.issues ?? [];
  const flagged = (field: keyof Values) => issues.some((issue) => issue.path[0] === field);
  const invalidAmount = amount.trim() !== '' && flagged('amount');
  const invalidEvery = repeat.every.trim() !== '' && flagged('repeat');

  /** Saves the item, with a success haptic, and closes the sheet. */
  const save = (values: Values) => {
    const db = database();
    const now = Date.now();
    const fields = {
      // Cleared, it shows the default 💰 again.
      icon: values.icon || null,
      name: values.name.trim(),
      amount: parseAmount(values.amount, currency, { allowZero: true })!,
      note: values.note.trim() || null,
      repeat: readRepeat(values.repeat),
    };
    try {
      if (item) {
        config.update(db, item.id, fields, now);
      } else {
        config.add(db, period.id, fields, newId(), now);
      }
    } catch {
      setFailed(true);
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    router.back();
  };

  /** Deletes the edited item, closes the sheet, and offers to undo. */
  const remove = () => {
    if (!item) {
      return;
    }
    if (!config.deleteWithUndo(item.id, t(config.deleted))) {
      setFailed(true);
      return;
    }
    router.back();
  };

  const nameField = (
    <Controller
      control={control}
      name="name"
      render={({ field }) => (
        <TextField
          accessibilityLabel={t('setup.items.name')}
          value={field.value}
          onChangeText={field.onChange}
          onBlur={field.onBlur}
          placeholder={t(config.placeholder)}
          placeholderTextColor="#9CA3AF"
          returnKeyType="done"
          fontSize={18}
          className="min-h-14 rounded-2xl bg-gray-100 px-4 text-black dark:bg-gray-900 dark:text-white"
        />
      )}
    />
  );

  return (
    <RecordSheet
      title={item ? t(config.editTitle) : t(config.title)}
      amount={{
        currency,
        value: amount,
        onChange: amountField.onChange,
        error: invalidAmount ? t(config.invalidAmount) : undefined,
        autoFocus: !item,
      }}
      failed={failed ? t(config.failed) : undefined}
      canSave={issues.length === 0}
      onSave={() => void handleSubmit(save)()}
      deleteButton={item && { label: t(config.delete), onPress: remove }}
    >
      <View className="flex-row items-center gap-3">
        <Controller
          control={control}
          name="icon"
          render={({ field }) => (
            <EmojiField
              value={field.value}
              onChange={field.onChange}
              size={56}
              placeholder={DEFAULT_ITEM_ICON}
              accessibilityLabel={t('setup.items.icon')}
              accessibilityHint={t('setup.items.iconHint')}
            />
          )}
        />
        <View className="flex-1">{nameField}</View>
      </View>

      <Controller
        control={control}
        name="note"
        render={({ field }) => (
          <TextField
            accessibilityLabel={t('setup.items.sheetNote')}
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            placeholder={t('setup.items.sheetNote')}
            placeholderTextColor="#9CA3AF"
            multiline
            style={styles.note}
            className="min-h-32 rounded-2xl bg-gray-100 px-4 py-4 text-black dark:bg-gray-900 dark:text-white"
          />
        )}
      />

      <View className="gap-2">
        <Controller
          control={control}
          name="repeat"
          render={({ field }) => (
            <RepeatFields
              value={field.value}
              onChange={field.onChange}
              amount={parseAmount(amount, currency, { allowZero: true }) ?? 0}
              period={period}
              currency={currency}
              counts={config.repeats}
              invalid={invalidEvery}
            />
          )}
        />
        {invalidEvery && (
          <ErrorText className="px-1 text-sm text-red-500">
            {t('setup.errors.invalidRepeatEvery')}
          </ErrorText>
        )}
      </View>
    </RecordSheet>
  );
}

// A multiline field starts its text at the top, unlike TextField's centred line.
const styles = StyleSheet.create({
  note: { textAlignVertical: 'top' },
});

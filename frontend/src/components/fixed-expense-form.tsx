import { zodResolver } from '@hookform/resolvers/zod';
import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Controller, useController, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { z } from 'zod';

import { database } from '@/db/client';
import { newId } from '@/db/ids';
import {
  addFixedExpense,
  readSettings,
  type StoredFixedExpense,
  updateFixedExpense,
} from '@/db/records';
import { localToday } from '@/domain/date';
import { amountToText, type CurrencyCode, parseAmount } from '@/domain/money';
import type { Period } from '@/domain/period';
import { DEFAULT_FIXED_EXPENSE_ICON } from '@/domain/emoji';
import { defaultFirstCharge } from '@/domain/repeat';

import { deleteFixedExpenseWithUndo } from './delete-expense';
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
 * allowed (BR-EXP-08, BR-INC-04), a name (BR-INC-02), and for a repeating
 * item an N from 1 to 99 (BR-INC-07).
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

/** Props of `FixedExpenseForm`. */
interface FixedExpenseFormProps {
  /** The period the item belongs to. */
  period: Period & { id: string };
  /** The item to edit; omitted to add one to the period. */
  item?: StoredFixedExpense;
}

/**
 * Renders the sheet that adds a fixed expense to a period, or edits one when
 * given `item` (BR-INC-02), built as an expense's: from the top, its icon,
 * one emoji that shows 💰 while none is chosen, beside its name, then its
 * amount, where 0 is allowed (BR-INC-04), an optional note, and its repeat
 * with how often it is charged in the period (BR-INC-07). A new one opens
 * with the name focused and comes last in the period's list. Saving
 * changes only that period (BR-INC-03), with a success haptic, and closes the
 * sheet. Deleting closes the sheet and offers to undo for a few seconds.
 */
export function FixedExpenseForm({ period, item }: FixedExpenseFormProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [failed, setFailed] = useState(false);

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
        updateFixedExpense(db, item.id, fields, now);
      } else {
        addFixedExpense(db, period.id, fields, newId(), now);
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
    if (!deleteFixedExpenseWithUndo(item.id, t('undo.fixedExpenseDeleted'))) {
      setFailed(true);
      return;
    }
    router.back();
  };

  return (
    <RecordSheet
      title={item ? t('fixedExpense.editTitle') : t('fixedExpense.title')}
      amount={{
        currency,
        value: amount,
        onChange: amountField.onChange,
        error: invalidAmount ? t('fixedExpense.invalidAmount') : undefined,
        autoFocus: false,
      }}
      failed={failed ? t('fixedExpense.failed') : undefined}
      canSave={issues.length === 0}
      onSave={() => void handleSubmit(save)()}
      deleteButton={item && { label: t('fixedExpense.delete'), onPress: remove }}
      lead={
        <View className="flex-row items-center gap-3">
          <Controller
            control={control}
            name="icon"
            render={({ field }) => (
              <EmojiField
                value={field.value}
                onChange={field.onChange}
                size={56}
                placeholder={DEFAULT_FIXED_EXPENSE_ICON}
                accessibilityLabel={t('fixedExpense.icon')}
                accessibilityHint={t('fixedExpense.iconHint')}
              />
            )}
          />
          <View className="flex-1">
            <Controller
              control={control}
              name="name"
              render={({ field }) => (
                <TextField
                  accessibilityLabel={t('setup.items.name')}
                  value={field.value}
                  onChangeText={field.onChange}
                  onBlur={field.onBlur}
                  placeholder={t('setup.fixedExpenses.placeholder')}
                  placeholderTextColor="#9CA3AF"
                  returnKeyType="done"
                  autoFocus={!item}
                  fontSize={18}
                  className="min-h-14 rounded-2xl bg-gray-100 px-4 text-black dark:bg-gray-900 dark:text-white"
                />
              )}
            />
          </View>
        </View>
      }
    >
      <Controller
        control={control}
        name="note"
        render={({ field }) => (
          <TextField
            accessibilityLabel={t('setup.items.note')}
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            placeholder={t('setup.items.note')}
            placeholderTextColor="#9CA3AF"
            multiline
            className="min-h-14 rounded-2xl bg-gray-100 px-4 py-4 text-black dark:bg-gray-900 dark:text-white"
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

import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo } from 'react';
import { Controller, useController, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { StyleSheet, View } from 'react-native';
import { z } from 'zod';

import { database } from '@/db/client';
import { newId } from '@/db/ids';
import { readAccount, type StoredPeriodItem } from '@/db/records';
import { localToday } from '@/domain/date';
import { DEFAULT_ITEM_ICON } from '@/domain/emoji';
import { amountToText, type CurrencyCode, parseAmount } from '@/domain/money';
import type { Period } from '@/domain/period';
import { defaultFirstCharge } from '@/domain/repeat';

import { EmojiField } from './emoji-field';
import { ErrorText } from './error-text';
import { type ItemDraft, itemDraftSchema, toItemFields } from './item-draft';
import { PERIOD_ITEM_KINDS, type PeriodItemKind } from './period-item-kinds';
import { repeatDraft, RepeatFields } from './repeat-fields';
import { SheetAction, SheetFrame, useSheetClose } from './sheet-frame';
import { TextField } from './text-field';

/** The form as typed: an item's draft, and its icon, `''` while it shows the default 💰. */
interface Values extends ItemDraft {
  icon: string;
}

/**
 * Builds the form's validation: the item's draft's (`itemDraftSchema`), and
 * any icon.
 * @returns A Zod schema for the form's values.
 */
const formSchema = (currency: CurrencyCode) =>
  itemDraftSchema(currency).safeExtend({ icon: z.string() });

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
  const { failed, saveAndClose, deleteAndClose } = useSheetClose();
  const config = PERIOD_ITEM_KINDS[kind];

  // Read once, as the sheet opens.
  const { currency, firstCharge } = useMemo(
    () => ({
      currency: readAccount(database()).currency,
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
    const now = Date.now();
    // Cleared, the icon shows the default 💰 again.
    const fields = { ...toItemFields(values, currency), icon: values.icon || null };
    saveAndClose(() =>
      item
        ? config.update(database(), item.id, fields, now)
        : config.add(database(), period.id, fields, newId(), now),
    );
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
    <SheetFrame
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
      actions={
        item && (
          <SheetAction
            tone="danger"
            label={t('expense.sheetDelete')}
            // Offers to undo for a few seconds.
            onPress={() => deleteAndClose(() => config.deleteWithUndo(item.id, t(config.deleted)))}
          />
        )
      }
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
    </SheetFrame>
  );
}

// A multiline field starts its text at the top, unlike TextField's centred line.
const styles = StyleSheet.create({
  note: { textAlignVertical: 'top' },
});

import { zodResolver } from '@hookform/resolvers/zod';
import { useMemo, useState } from 'react';
import { Controller, useController, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';

import { database } from '@/db/client';
import { newId } from '@/db/ids';
import { addExtraIncome, type StoredExtraIncome, updateExtraIncome } from '@/db/records';
import { clampSpentAt } from '@/domain/expense';
import { amountToText, type CurrencyCode, parseAmount } from '@/domain/money';

import { deleteIncomeWithUndo } from './delete-expense';
import { SheetAction, SheetFrame, useSheetClose } from './sheet-frame';
import { TextField } from './text-field';
import { useSheetBounds, WhenField } from './when-field';

/** The form as typed: the amount stays text until it is saved. */
interface Values {
  amount: string;
  description: string;
  /** When it arrived, in milliseconds since the epoch. */
  receivedAt: number;
}

/**
 * Builds the form's validation: an amount greater than 0 with the decimals
 * the currency allows (BR-EXP-08).
 * @returns A Zod schema for the form's values.
 */
const formSchema = (currency: CurrencyCode) =>
  z.object({
    amount: z.string().refine((text) => parseAmount(text, currency) !== null),
    description: z.string(),
    receivedAt: z.number(),
  });

/** Props of `IncomeForm`. */
interface IncomeFormProps {
  /** The extra income to edit; omitted to record new one. */
  income?: StoredExtraIncome;
}

/**
 * Renders the form that records extra income (BR-INC-06), or edits it when
 * given `income`: an amount, an optional description, and when it arrived,
 * which starts at now and can move back, but not later than now nor before
 * the first period, as for an expense (BR-EXP-02). New income opens with the
 * amount focused. Saving writes to the device first, with a success haptic,
 * and raises today's allowance straight away (BR-CALC-02). Deleting closes
 * the sheet and offers to undo for a few seconds.
 */
export function IncomeForm({ income }: IncomeFormProps) {
  const { t } = useTranslation();
  const { failed, saveAndClose, deleteAndClose } = useSheetClose();
  const { currency, earliest } = useSheetBounds();
  const [openedAt] = useState(Date.now);
  const schema = useMemo(() => formSchema(currency), [currency]);
  const { control, handleSubmit } = useForm<Values>({
    resolver: zodResolver(schema),
    defaultValues: income
      ? {
          amount: amountToText(income.amount, currency),
          description: income.description ?? '',
          receivedAt: income.receivedAt,
        }
      : { amount: '', description: '', receivedAt: openedAt },
  });
  const { field: amountField } = useController({ control, name: 'amount' });
  const amount = amountField.value;
  const valid = parseAmount(amount, currency) !== null;
  const invalidAmount = amount.trim() !== '' && !valid;

  /** Saves the income, with a success haptic, and closes the sheet. */
  const save = (values: Values) => {
    const now = Date.now();
    const saved = {
      amount: parseAmount(values.amount, currency)!,
      receivedAt: clampSpentAt(values.receivedAt, now, earliest),
      description: values.description.trim() || null,
    };
    saveAndClose(() =>
      income
        ? updateExtraIncome(database(), income.id, saved, now)
        : addExtraIncome(database(), saved, newId(), now),
    );
  };

  return (
    <SheetFrame
      title={income ? t('income.editTitle') : t('income.title')}
      amount={{
        currency,
        value: amount,
        onChange: amountField.onChange,
        error: invalidAmount ? t('expense.invalidAmount') : undefined,
        autoFocus: !income,
      }}
      failed={failed ? t('income.failed') : undefined}
      canSave={valid}
      onSave={() => void handleSubmit(save)()}
      actions={
        income && (
          <SheetAction
            tone="danger"
            label={t('expense.sheetDelete')}
            // Offers to undo for a few seconds.
            onPress={() =>
              deleteAndClose(() => deleteIncomeWithUndo(income.id, t('undo.incomeDeleted')))
            }
          />
        )
      }
    >
      <Controller
        control={control}
        name="description"
        render={({ field }) => (
          <TextField
            accessibilityLabel={t('income.description')}
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            placeholder={t('income.descriptionPlaceholder')}
            placeholderTextColor="#9CA3AF"
            multiline
            maxLength={500}
            className="min-h-14 rounded-2xl bg-gray-100 px-4 py-4 text-black dark:bg-gray-900 dark:text-white"
          />
        )}
      />

      <Controller
        control={control}
        name="receivedAt"
        render={({ field }) => (
          <WhenField
            value={field.value}
            onChange={field.onChange}
            earliest={earliest}
            className="rounded-3xl bg-gray-50 dark:bg-gray-950"
          />
        )}
      />
    </SheetFrame>
  );
}

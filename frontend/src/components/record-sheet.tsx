import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyboardAvoidingView, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { CurrencyCode } from '@/domain/money';

import { AmountInput } from './amount-input';
import { ErrorText } from './error-text';
import { PressableScale } from './pressable-scale';

/**
 * Renders a sheet's title with a close button beside it, which goes back
 * without saving.
 */
export function SheetHeader({ title }: { title: string }) {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <View className="flex-row items-center justify-between gap-4 px-6 pb-2 pt-6">
      <Text
        accessibilityRole="header"
        className="flex-shrink text-3xl font-bold text-black dark:text-white"
      >
        {title}
      </Text>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={t('expense.close')}
        onPress={() => router.back()}
        className="h-10 w-10 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-900"
      >
        <SymbolView name={{ ios: 'xmark', android: 'close' }} size={16} tintColor="#6B7280" />
      </PressableScale>
    </View>
  );
}

/** The amount a record sheet leads with, as typed. */
interface SheetAmount {
  currency: CurrencyCode;
  /** The amount as typed, as `AmountInput` takes it, e.g. `"1234.5"`. */
  value: string;
  onChange: (text: string) => void;
  /** Says why the typed amount can't be saved; unset while it can, or before one is typed. */
  error?: string;
  /** Focuses it as the sheet opens, as a new record does. */
  autoFocus: boolean;
}

/** Props of `RecordSheet`. */
interface RecordSheetProps {
  title: string;
  /** The fields above the amount, e.g. a fixed expense's icon and name; unset to lead with the amount. */
  lead?: ReactNode;
  amount: SheetAmount;
  /** The fields under the amount; unset when the amount is the last field. */
  children?: ReactNode;
  /** Says that saving or deleting failed, above the Save button; unset otherwise. */
  failed?: string;
  canSave: boolean;
  onSave: () => void;
  /** The delete button under Save, e.g. "Delete expense"; unset for a new record. */
  deleteButton?: { label: string; onPress: () => void };
}

/**
 * Renders the sheet that records or edits one record, e.g. an expense: a
 * title with a close button, the amount with its error under it, first
 * unless `lead` puts fields above it, the record's other fields, and, kept above the keyboard, why saving
 * failed, Save (disabled until `canSave`), and the delete button when given.
 * Closing goes back without saving.
 */
export function RecordSheet({
  title,
  lead,
  amount,
  children,
  failed,
  canSave,
  onSave,
  deleteButton,
}: RecordSheetProps) {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();

  return (
    <KeyboardAvoidingView behavior="padding" className="flex-1 bg-white dark:bg-black">
      <SheetHeader title={title} />

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-6 px-6 pb-6 pt-2"
      >
        {lead}
        <View className="gap-2">
          <AmountInput
            currency={amount.currency}
            locale={i18n.language}
            value={amount.value}
            onChangeText={amount.onChange}
            invalid={amount.error !== undefined}
            autoFocus={amount.autoFocus}
            accessibilityLabel={t('expense.amount')}
            placeholder="0"
          />
          {amount.error !== undefined && (
            <ErrorText className="text-sm text-red-500">{amount.error}</ErrorText>
          )}
        </View>
        {children}
      </ScrollView>

      <View style={{ paddingBottom: insets.bottom + 12 }} className="gap-2 px-6 pt-3">
        {failed !== undefined && (
          <ErrorText className="text-center text-sm text-red-500">{failed}</ErrorText>
        )}
        <PressableScale
          accessibilityRole="button"
          accessibilityState={{ disabled: !canSave }}
          disabled={!canSave}
          onPress={onSave}
          className={`min-h-14 items-center justify-center rounded-2xl ${
            canSave ? 'bg-emerald-500' : 'bg-gray-200 dark:bg-gray-800'
          }`}
        >
          <Text
            className={`text-lg font-semibold ${
              canSave ? 'text-white' : 'text-gray-400 dark:text-gray-600'
            }`}
          >
            {t('expense.save')}
          </Text>
        </PressableScale>
        {deleteButton && (
          <PressableScale
            accessibilityRole="button"
            onPress={deleteButton.onPress}
            className="min-h-12 items-center justify-center"
          >
            <Text className="text-base font-semibold text-red-600 dark:text-red-400">
              {deleteButton.label}
            </Text>
          </PressableScale>
        )}
      </View>
    </KeyboardAvoidingView>
  );
}

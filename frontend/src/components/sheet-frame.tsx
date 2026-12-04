import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { SymbolView } from 'expo-symbols';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { KeyboardAvoidingView, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import type { CurrencyCode } from '@/domain/money';

import { AmountInput } from './amount-input';
import { ErrorText } from './error-text';
import { PressableScale } from './pressable-scale';

/** Plays the haptic of a plain save. */
const savedHaptic = () => void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

/**
 * Runs a sheet's writes, each closing the sheet once it works (see
 * `SheetFrame`). A write that fails leaves the sheet open, saying so.
 * @returns `failed`, true once a write failed; `saveAndClose(write, then)`,
 *   which runs `write`, then `then` with its result, a success haptic when
 *   omitted, and closes the sheet; and `deleteAndClose(remove)`, which
 *   closes it once `remove`, a delete that offers to undo, returns true.
 */
export function useSheetClose() {
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  /** Writes, follows up, e.g. with a haptic, and closes the sheet; says so if the write throws. */
  const saveAndClose = <T,>(write: () => T, then: (result: T) => void = savedHaptic) => {
    let result: T;
    try {
      result = write();
    } catch {
      setFailed(true);
      return;
    }
    then(result);
    router.back();
  };
  /** Deletes and closes the sheet; says so if the delete fails. */
  const deleteAndClose = (remove: () => boolean) => {
    if (!remove()) {
      setFailed(true);
      return;
    }
    router.back();
  };
  return { failed, saveAndClose, deleteAndClose };
}

/** Renders a sheet's round close button, which goes back without saving. */
export function CloseButton() {
  const { t } = useTranslation();
  const router = useRouter();
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityLabel={t('expense.close')}
      onPress={() => router.back()}
      className="h-10 w-10 items-center justify-center rounded-full bg-gray-100 dark:bg-gray-900"
    >
      <SymbolView name={{ ios: 'xmark', android: 'close' }} size={16} tintColor="#6B7280" />
    </PressableScale>
  );
}

/** Renders a sheet's title with the close button beside it. */
export function SheetHeader({ title }: { title: string }) {
  return (
    <View className="flex-row items-center justify-between gap-4 px-6 pb-2 pt-6">
      <Text
        accessibilityRole="header"
        className="flex-shrink text-3xl font-bold text-black dark:text-white"
      >
        {title}
      </Text>
      <CloseButton />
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

/** Props of `SheetFrame`. */
interface SheetFrameProps {
  title: string;
  /** The amount a record's sheet leads with, e.g. an expense's; none when omitted. */
  amount?: SheetAmount;
  /** The fields, under the amount when there is one. */
  children?: ReactNode;
  /** Says that saving or deleting failed, above the Save button; unset otherwise. */
  failed?: string;
  canSave: boolean;
  onSave: () => void;
  /** What the sheet offers under Save, e.g. a `SheetAction` that deletes; none when omitted. */
  actions?: ReactNode;
}

/**
 * Renders a sheet that adds or edits something, e.g. an expense or a
 * category: a title with a close button, the amount as large bold text with
 * its error under it when given, the fields, and, kept above the keyboard,
 * why saving failed, Save (disabled until `canSave`), and the sheet's other
 * actions. Closing goes back without saving.
 */
export function SheetFrame({
  title,
  amount,
  children,
  failed,
  canSave,
  onSave,
  actions,
}: SheetFrameProps) {
  const { t, i18n } = useTranslation();
  const insets = useSafeAreaInsets();

  return (
    <KeyboardAvoidingView behavior="padding" className="flex-1 bg-white dark:bg-black">
      <SheetHeader title={title} />

      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerClassName="gap-6 px-6 pb-6 pt-2"
      >
        {amount && (
          <View className="gap-2">
            <AmountInput
              currency={amount.currency}
              locale={i18n.language}
              value={amount.value}
              onChangeText={amount.onChange}
              invalid={amount.error !== undefined}
              autoFocus={amount.autoFocus}
              size="display"
              accessibilityLabel={t('expense.amount')}
              placeholder="0"
            />
            {amount.error !== undefined && (
              <ErrorText className="text-sm text-red-500">{amount.error}</ErrorText>
            )}
          </View>
        )}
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
        {actions}
      </View>
    </KeyboardAvoidingView>
  );
}

/** The text color of each kind of `SheetAction`. */
const ACTION_TEXT = {
  danger: 'text-red-600 dark:text-red-400',
  primary: 'text-blue-600 dark:text-blue-400',
  disabled: 'text-gray-400 dark:text-gray-600',
} as const;

/**
 * Renders a text button under a sheet's Save, e.g. "Delete" in red, or
 * "Archive" in blue; gray while `disabled`.
 */
export function SheetAction({
  label,
  onPress,
  tone,
  disabled,
}: {
  label: string;
  onPress: () => void;
  tone: 'danger' | 'primary';
  /** Grays it out and ignores presses; unset for one that is always offered, e.g. Delete. */
  disabled?: boolean;
}) {
  return (
    <PressableScale
      accessibilityRole="button"
      accessibilityState={disabled === undefined ? undefined : { disabled }}
      disabled={disabled}
      onPress={onPress}
      className="min-h-12 items-center justify-center"
    >
      <Text className={`text-base font-semibold ${ACTION_TEXT[disabled ? 'disabled' : tone]}`}>
        {label}
      </Text>
    </PressableScale>
  );
}

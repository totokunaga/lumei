import * as Haptics from 'expo-haptics';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { Alert, Text, View } from 'react-native';

import { database } from '@/db/client';
import { newId } from '@/db/ids';
import {
  addCategory,
  countCategoryExpenses,
  deleteCategory,
  type ManagedCategory,
  readManagedCategories,
  restoreCategory,
  setCategoryArchived,
  updateCategory,
} from '@/db/records';
import { CATEGORY_NAME_MAX, canArchive, isCategoryNameTaken } from '@/domain/category';

import { EmojiField } from './emoji-field';
import { ErrorText } from './error-text';
import { SheetAction, SheetFrame } from './sheet-frame';
import { TextField } from './text-field';
import { offerUndo } from './undo-banner';

/** The form as typed. */
interface Values {
  name: string;
  emoji: string;
}

/** Props of `CategoryForm`. */
interface CategoryFormProps {
  /** The category to edit; omitted to add one. */
  category?: ManagedCategory;
}

/**
 * Renders the sheet that adds a category or edits one (BR-CAT-02): an emoji,
 * typed from the keyboard, which grows briefly as it changes, and a name. A
 * name another category already has, archived ones included, ignoring case,
 * can't be saved (BR-CAT-04). Editing also archives the category, closing
 * the sheet with a few seconds to undo, unless it is the last active one,
 * or unarchives it (BR-CAT-03). It also deletes a category no expense uses,
 * with a few seconds to undo; for one with expenses, it offers to archive it
 * instead, and an archived one with expenses offers no deletion (BR-CAT-05).
 * The last active category can't be deleted either. Saving writes to the
 * device first, with a success haptic.
 */
export function CategoryForm({ category }: CategoryFormProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [failed, setFailed] = useState(false);
  // Read once: the sheet checks names against the categories as they were when it opened.
  const existing = useMemo(() => readManagedCategories(database()), []);
  // How many expenses keep the category, which decides whether it can be deleted (BR-CAT-05).
  const used = useMemo(
    () => (category ? countCategoryExpenses(database(), category.id) : 0),
    [category],
  );
  const all = [...existing.active, ...existing.archived];
  const archived = category?.archivedAt != null;

  const { control, handleSubmit } = useForm<Values>({
    defaultValues: { name: category?.name ?? '', emoji: category?.emoji ?? '' },
  });
  const [name, emoji] = useWatch({ control, name: ['name', 'emoji'] });
  const taken = name.trim() !== '' && isCategoryNameTaken(name, all, category?.id);
  const valid = name.trim() !== '' && emoji !== '' && !taken;

  /** Saves the category, with a success haptic, and closes the sheet. */
  const save = (values: Values) => {
    const db = database();
    try {
      if (category) {
        updateCategory(db, category.id, values, Date.now());
      } else {
        addCategory(db, values, newId(), Date.now());
      }
    } catch {
      setFailed(true);
      return;
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    router.back();
  };

  /** Archives or unarchives the category and closes the sheet; archiving offers to undo. */
  const toggleArchived = () => {
    if (!category) {
      return;
    }
    try {
      setCategoryArchived(database(), category.id, !archived, Date.now());
    } catch {
      setFailed(true);
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (!archived) {
      offerUndo({
        message: t('categories.archivedMessage', { name: category.name }),
        undo: () => setCategoryArchived(database(), category.id, false, Date.now()),
      });
    }
    router.back();
  };

  /**
   * Deletes the category and closes the sheet, offering to undo; for one with
   * expenses, asks to archive it instead (BR-CAT-05).
   */
  const remove = () => {
    if (!category) {
      return;
    }
    if (used > 0) {
      Alert.alert(
        t('categories.inUse', { name: category.name, count: used }),
        t('categories.inUseMessage'),
        [
          { text: t('categories.cancel'), style: 'cancel' },
          { text: t('categories.archive'), onPress: toggleArchived },
        ],
      );
      return;
    }
    let deleted: ManagedCategory | null;
    try {
      deleted = deleteCategory(database(), category.id, Date.now());
    } catch {
      setFailed(true);
      return;
    }
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    if (deleted) {
      const gone = deleted;
      offerUndo({
        message: t('categories.deletedMessage', { name: gone.name }),
        undo: () => restoreCategory(database(), gone, newId(), Date.now()),
      });
    }
    router.back();
  };

  const lastActive = !archived && !canArchive(existing.active.length);
  // An archived category with expenses has nothing left to offer instead of deleting.
  const deletable = !lastActive && !(archived && used > 0);

  return (
    <SheetFrame
      title={category ? t('categories.editTitle') : t('categories.newTitle')}
      failed={failed ? t('categories.failed') : undefined}
      canSave={valid}
      onSave={() => void handleSubmit(save)()}
      actions={
        category && (
          <>
            <SheetAction
              tone="primary"
              label={archived ? t('categories.unarchive') : t('categories.archive')}
              disabled={lastActive}
              onPress={toggleArchived}
            />
            <Text className="text-center text-sm text-gray-500 dark:text-gray-400">
              {lastActive
                ? t('categories.lastActive')
                : archived
                  ? t('categories.unarchiveHint')
                  : t('categories.archiveHint')}
            </Text>
            {deletable && (
              <SheetAction tone="danger" label={t('categories.delete')} onPress={remove} />
            )}
          </>
        )
      }
    >
      <View className="items-center gap-2">
        <Controller
          control={control}
          name="emoji"
          render={({ field }) => (
            <EmojiField
              value={field.value}
              onChange={field.onChange}
              size={96}
              placeholder="🙂"
              accessibilityLabel={t('categories.emoji')}
              accessibilityHint={t('categories.emojiHint')}
              autoFocus={!category}
            />
          )}
        />
        <Text className="text-sm text-gray-500 dark:text-gray-400">
          {t('categories.emojiHint')}
        </Text>
      </View>

      <View className="gap-2">
        <Controller
          control={control}
          name="name"
          render={({ field }) => (
            <TextField
              accessibilityLabel={t('categories.name')}
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              placeholder={t('categories.namePlaceholder')}
              placeholderTextColor="#9CA3AF"
              maxLength={CATEGORY_NAME_MAX}
              returnKeyType="done"
              fontSize={18}
              className="min-h-14 rounded-2xl bg-gray-100 px-4 text-black dark:bg-gray-900 dark:text-white"
            />
          )}
        />
        {taken && (
          <ErrorText className="px-1 text-sm text-red-500">
            {t('categories.nameTaken', { name: name.trim() })}
          </ErrorText>
        )}
      </View>
    </SheetFrame>
  );
}

// Renames the default categories into the app language after it changes in
// Settings (BR-CAT-06).
import { listCategorySets } from '@/api/generated';
import { database } from '@/db/client';
import { derivedId } from '@/db/ids';
import { readManagedCategories, readSettings, renameCategories } from '@/db/records';
import { useLocalData } from '@/db/store';
import { defaultCategoryRenames } from '@/domain/category';
import type { CategoryLanguage } from '@/domain/setup';

/**
 * Renames the account's default categories the user hasn't renamed into a
 * language, with the names from the API's category set of the account's
 * region (BR-CAT-06). Without the set, e.g. offline or on an error, or
 * without an open account, the names stay as they are, and nothing tries
 * again later.
 */
export const renameDefaultCategories = async (language: CategoryLanguage): Promise<void> => {
  try {
    const res = await listCategorySets();
    const { userId } = useLocalData.getState();
    if (res.status !== 200 || !userId) {
      return;
    }
    const db = database();
    const set = res.data.sets.find((candidate) => candidate.region === readSettings(db)?.region);
    if (!set) {
      return;
    }
    const { active, archived } = readManagedCategories(db);
    const renames = defaultCategoryRenames([...active, ...archived], set, {
      userId,
      language,
      derivedId,
    });
    renameCategories(db, renames, Date.now());
  } catch {
    // Offline, or the account closed meanwhile: the names stay.
  }
};

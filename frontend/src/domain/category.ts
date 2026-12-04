// Rules for the user's categories (BR-CAT-02 to BR-CAT-04, BR-CAT-06).
import type { CategoryLanguage, DefaultCategorySet } from './setup';

/** The longest category name, in characters, so it fits on an expense's category chip. */
export const CATEGORY_NAME_MAX = 30;

/** A category as these rules need it. */
interface NamedCategory {
  id: string;
  name: string;
}

/**
 * Works out the form of a name that uniqueness compares: without the spaces
 * around it, and in lower case, as the API compares them (BR-CAT-04).
 * @returns e.g. "coffee" for " Coffee ".
 */
export const nameKey = (name: string): string => name.trim().toLowerCase();

/**
 * Checks whether another category, active or archived, already has the name,
 * ignoring case and the spaces around it (BR-CAT-04).
 * @param categories The user's categories that aren't deleted.
 * @param exceptId The category being renamed, which may keep its own name.
 * @returns True if the name is taken, e.g. for "coffee" next to "Coffee".
 */
export const isCategoryNameTaken = (
  name: string,
  categories: readonly NamedCategory[],
  exceptId?: string,
): boolean => {
  const key = nameKey(name);
  return categories.some((category) => category.id !== exceptId && nameKey(category.name) === key);
};

/**
 * Checks whether a category may be archived: one active category must stay,
 * so an expense can always be recorded (BR-CAT-03).
 * @param activeCount How many categories are active, including this one.
 */
export const canArchive = (activeCount: number): boolean => activeCount > 1;

/**
 * Moves one item of a list to another place, e.g. a category the user
 * dragged (BR-CAT-02).
 * @param from The item's index.
 * @param to Its new index; clamped to the list.
 * @returns A new list; the same order if either index is outside it.
 */
export const moveItem = <T>(items: readonly T[], from: number, to: number): T[] => {
  const moved = [...items];
  if (from < 0 || from >= items.length) {
    return moved;
  }
  const [item] = moved.splice(from, 1);
  moved.splice(Math.min(Math.max(0, to), moved.length), 0, item);
  return moved;
};

/** A new name for one category. */
export interface CategoryRename {
  id: string;
  name: string;
}

/**
 * Works out which default categories to rename after the app language
 * changes (BR-CAT-06): each of the region's defaults, active or archived,
 * whose name is still the set's name for it in some language, gets the name
 * in the new language. A default the user renamed keeps its name, as does a
 * category the user added, and a default whose new name another category
 * already has, counting the renames before it (BR-CAT-04).
 * @param categories The user's categories that aren't deleted.
 * @param set The default category set of the account's region.
 * @param derivedId How a default category's ID derives from the user and its key (`src/db/ids.ts`).
 * @returns The renames, in the set's order, e.g. `[{ id, name: '外食' }]` for
 *   an untouched "Eat Out" in Japanese; empty when no name changes.
 */
export const defaultCategoryRenames = (
  categories: readonly NamedCategory[],
  set: DefaultCategorySet,
  {
    userId,
    language,
    derivedId,
  }: {
    userId: string;
    language: CategoryLanguage;
    derivedId: (...parts: string[]) => string;
  },
): CategoryRename[] => {
  const names = categories.map(({ id, name }) => ({ id, name }));
  const renames: CategoryRename[] = [];
  for (const defaults of set.categories) {
    const category = names.find(({ id }) => id === derivedId(userId, 'category', defaults.key));
    const target = defaults.name[language];
    const untouched =
      category !== undefined &&
      Object.values(defaults.name).some((name) => nameKey(name) === nameKey(category.name));
    if (
      untouched &&
      nameKey(category.name) !== nameKey(target) &&
      !isCategoryNameTaken(target, names, category.id)
    ) {
      category.name = target;
      renames.push({ id: category.id, name: target });
    }
  }
  return renames;
};

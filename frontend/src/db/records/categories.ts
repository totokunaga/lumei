// The user's categories (BR-CAT-02 to BR-CAT-06).
import { and, asc, count, eq, isNull, ne, sql } from 'drizzle-orm';

import type { Database } from '@/db/client';
import { categories, expenses } from '@/db/schema';
import type { CategoryRename } from '@/domain/category';

import { write } from './write';

/** A category as offered when recording an expense. */
export type Category = Pick<typeof categories.$inferSelect, 'id' | 'name' | 'emoji'>;

/**
 * Reads the categories offered for a new expense: the active ones, in the
 * user's order (BR-CAT-02, BR-CAT-03).
 * @returns The categories, first position first.
 */
export const readCategories = (db: Database): Category[] =>
  db
    .select({ id: categories.id, name: categories.name, emoji: categories.emoji })
    .from(categories)
    .where(and(isNull(categories.archivedAt), isNull(categories.deletedAt)))
    .orderBy(asc(categories.position))
    .all();

/**
 * Reads a category, archived or not, e.g. to show the one an expense in an
 * archived category keeps (BR-CAT-03).
 * @returns The category, or null if there is none with the ID.
 */
export const readCategory = (db: Database, id: string): Category | null =>
  db
    .select({ id: categories.id, name: categories.name, emoji: categories.emoji })
    .from(categories)
    .where(eq(categories.id, id))
    .get() ?? null;

/** A category as the Categories screen and its edit sheet show it (BR-CAT-02, BR-CAT-03). */
export type ManagedCategory = Pick<
  typeof categories.$inferSelect,
  'id' | 'name' | 'emoji' | 'position' | 'archivedAt'
>;

/** The categories the user manages: those not deleted, split by whether they are archived. */
export interface ManagedCategories {
  /** The active ones, in the user's order (BR-CAT-02). */
  active: ManagedCategory[];
  /** The archived ones, by name (BR-CAT-03). */
  archived: ManagedCategory[];
}

/**
 * Reads every category that isn't deleted, for the Categories screen and the
 * name check (BR-CAT-02 to BR-CAT-04).
 * @returns The active ones in the user's order, and the archived ones by name.
 */
export const readManagedCategories = (db: Database): ManagedCategories => {
  const rows = db
    .select({
      id: categories.id,
      name: categories.name,
      emoji: categories.emoji,
      position: categories.position,
      archivedAt: categories.archivedAt,
    })
    .from(categories)
    .where(isNull(categories.deletedAt))
    .orderBy(asc(categories.position), asc(categories.name))
    .all();
  return {
    active: rows.filter((row) => row.archivedAt === null),
    archived: rows
      .filter((row) => row.archivedAt !== null)
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
};

/**
 * Reads a category to edit, archived or not.
 * @returns It, or null if there is none with the ID, or it was deleted.
 */
export const readManagedCategory = (db: Database, id: string): ManagedCategory | null =>
  db
    .select({
      id: categories.id,
      name: categories.name,
      emoji: categories.emoji,
      position: categories.position,
      archivedAt: categories.archivedAt,
    })
    .from(categories)
    .where(and(eq(categories.id, id), isNull(categories.deletedAt)))
    .get() ?? null;

/** A category's name and emoji as the user typed them. */
export interface CategoryFields {
  name: string;
  emoji: string;
}

/**
 * Works out the position after every category's, so a new or unarchived one
 * comes last when recording an expense (BR-CAT-02).
 * @returns e.g. 8 when the highest position is 7; 0 without categories.
 */
const nextCategoryPosition = (db: Database): number =>
  (db
    .select({ highest: sql<number | null>`max(${categories.position})` })
    .from(categories)
    .where(isNull(categories.deletedAt))
    .get()?.highest ?? -1) + 1;

/**
 * Saves a new category, last in the user's order, and marks it pending for
 * sync (BR-CAT-02). The caller checks that its name is free (BR-CAT-04).
 * @param id The new record's ID, from `newId()`.
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const addCategory = (db: Database, fields: CategoryFields, id: string, now: number): void =>
  write(db, now, (w) =>
    w.insertRecord(categories, {
      id,
      name: fields.name.trim(),
      emoji: fields.emoji,
      position: nextCategoryPosition(w.db),
      archivedAt: null,
    }),
  );

/**
 * Renames a category or changes its emoji (BR-CAT-02). Its expenses show
 * the new name and emoji straight away. The caller checks that the name is
 * free (BR-CAT-04).
 * @param now When the user saved it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const updateCategory = (
  db: Database,
  id: string,
  fields: CategoryFields,
  now: number,
): void =>
  write(db, now, (w) =>
    w.updateRecord(
      categories,
      { name: fields.name.trim(), emoji: fields.emoji },
      and(eq(categories.id, id), isNull(categories.deletedAt)),
    ),
  );

/**
 * Archives a category, so it isn't offered for new expenses while past
 * expenses keep it, or unarchives it, last in the user's order (BR-CAT-03).
 * @param now When the user did it, in milliseconds since the epoch; also
 *   the archive's date.
 * @throws If the write fails; nothing is saved then.
 */
export const setCategoryArchived = (
  db: Database,
  id: string,
  archived: boolean,
  now: number,
): void =>
  write(db, now, (w) =>
    w.updateRecord(
      categories,
      archived ? { archivedAt: now } : { archivedAt: null, position: nextCategoryPosition(w.db) },
      and(eq(categories.id, id), isNull(categories.deletedAt)),
    ),
  );

/**
 * Saves the user's order of the active categories: the order shown when
 * recording an expense (BR-CAT-02). Only categories whose position changes
 * are written, so only they sync.
 * @param ids Every active category's ID, in the new order.
 * @param now When the user reordered them, in milliseconds since the epoch.
 * @throws If a write fails; nothing is saved then.
 */
export const reorderCategories = (db: Database, ids: readonly string[], now: number): void =>
  write(db, now, (w) => {
    const current = new Map(
      readManagedCategories(w.db).active.map((category) => [category.id, category.position]),
    );
    ids.forEach((id, position) => {
      if (current.has(id) && current.get(id) !== position) {
        w.updateRecord(categories, { position }, eq(categories.id, id));
      }
    });
  });

/**
 * Renames categories in one transaction, e.g. the default ones after the app
 * language changes (BR-CAT-06). Only categories whose name changes are
 * written, so only they sync; deleted ones are left alone. The caller checks
 * that the names are free (BR-CAT-04).
 * @param now When the language changed, in milliseconds since the epoch.
 * @throws If a write fails; nothing is renamed then.
 */
export const renameCategories = (
  db: Database,
  renames: readonly CategoryRename[],
  now: number,
): void =>
  write(db, now, (w) => {
    for (const { id, name } of renames) {
      w.updateRecord(
        categories,
        { name },
        and(eq(categories.id, id), ne(categories.name, name), isNull(categories.deletedAt)),
      );
    }
  });

/**
 * Counts the expenses that have a category, deleted ones left out, in every
 * period: a category can be deleted only without any (BR-CAT-05).
 * @returns e.g. 0 for a category no expense uses.
 */
export const countCategoryExpenses = (db: Database, id: string): number =>
  db
    .select({ n: count() })
    .from(expenses)
    .where(and(eq(expenses.categoryId, id), isNull(expenses.deletedAt)))
    .get()?.n ?? 0;

/**
 * Deletes a category no expense uses (BR-CAT-05). The caller checks with
 * `countCategoryExpenses`; if another device recorded an expense in it before
 * the deletion synced, the API archives it instead, and the device pulls it
 * back archived.
 * @param now When the user deleted it, in milliseconds since the epoch.
 * @returns The deleted category, to undo with `restoreCategory`; null if it
 *   was already gone.
 * @throws If the write fails; nothing is deleted then.
 */
export const deleteCategory = (db: Database, id: string, now: number): ManagedCategory | null =>
  write(db, now, (w) => {
    const stored = readManagedCategory(w.db, id);
    if (stored) {
      w.softDelete(categories, eq(categories.id, id));
    }
    return stored;
  });

/**
 * Undoes a category's deletion (BR-CAT-05): saves it again in its old place,
 * as a new record, since a deleted row can't come back (BR-OFF-05).
 * @param deleted The category `deleteCategory` returned.
 * @param id The new record's ID, from `newId()`.
 * @param now When the user undid it, in milliseconds since the epoch.
 * @throws If the write fails; nothing is saved then.
 */
export const restoreCategory = (
  db: Database,
  deleted: ManagedCategory,
  id: string,
  now: number,
): void =>
  write(db, now, (w) =>
    w.insertRecord(categories, {
      id,
      name: deleted.name,
      emoji: deleted.emoji,
      position: deleted.position,
      archivedAt: deleted.archivedAt,
    }),
  );

// A stand-in for src/db/client.ts: the same functions on in-memory sql.js
// databases, migrated from the same drizzle/ files, since expo-sqlite is
// native. test/setup.ts loads it for every test. Each account keeps its
// database until the test ends, so a test can close and reopen it as an app
// restart would.
import type { Logger } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/sql-js';
import { migrate } from 'drizzle-orm/sql-js/migrator';
import initSqlJs, { type SqlJsStatic } from 'sql.js';

import type { Database } from '@/db/client';
import * as schema from '@/db/schema';

let sqlJs: Promise<SqlJsStatic> | null = null;
const databases = new Map<string, Database>();
let current: string | null = null;

/** How many SQL statements the test databases have run, for `countStatements`. */
let statements = 0;

/** Counts every statement Drizzle runs on a test database. */
const logger: Logger = {
  logQuery: () => {
    statements += 1;
  },
};

/**
 * Counts the SQL statements the test databases run while `run` runs, e.g.
 * how many reads a screen makes after a write.
 * @returns e.g. 9.
 */
export const countStatements = async (run: () => unknown): Promise<number> => {
  const before = statements;
  await run();
  return statements - before;
};

/**
 * Creates an in-memory database migrated from drizzle/.
 * @returns The database.
 */
const migratedDatabase = async (): Promise<Database> => {
  sqlJs ??= initSqlJs();
  const db = drizzle(new (await sqlJs).Database(), { schema, logger });
  migrate(db, { migrationsFolder: 'drizzle' });
  return db;
};

/**
 * Opens the account's in-memory database, creating and migrating it on first use.
 * @returns The database.
 */
export const openUserDatabase = async (userId: string): Promise<Database> => {
  let db = databases.get(userId);
  if (!db) {
    db = await migratedDatabase();
    databases.set(userId, db);
  }
  current = userId;
  return db;
};

/**
 * Gets the open account database.
 * @returns The database.
 * @throws If none is open.
 */
export const database = (): Database => {
  const db = current && databases.get(current);
  if (!db) {
    throw new Error('No account database is open');
  }
  return db;
};

/** Closes the open database, keeping its data. */
export const closeUserDatabase = (): void => {
  current = null;
};

/** Deletes the account's database. */
export const deleteUserDatabase = (userId: string): void => {
  if (current === userId) {
    current = null;
  }
  databases.delete(userId);
};

/** Deletes every database, before each test. */
export const resetDatabases = (): void => {
  databases.clear();
  current = null;
};

/**
 * Tells whether the account still has a database on the "device".
 * @returns True until `deleteUserDatabase` removes it.
 */
export const hasDatabase = (userId: string): boolean => databases.has(userId);

/**
 * Opens a migrated in-memory database that no account owns, e.g. to stand in
 * for one of a user's devices in a sync test.
 * @returns The database.
 */
export const openDeviceDatabase = (): Promise<Database> => migratedDatabase();

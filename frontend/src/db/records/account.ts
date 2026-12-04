// The account's settings, and the setup that creates them (BR-ACC-06, BR-SET).
import { isNull } from 'drizzle-orm';

import type { Database } from '@/db/client';
import { categories, fixedExpenses, incomes, periods, savingTargets, settings } from '@/db/schema';
import type { BigPurchaseSpread } from '@/domain/calculations';
import type { CurrencyCode } from '@/domain/money';
import type { SetupRecords } from '@/domain/setup';

import { write } from './write';

/** The account settings as stored. */
export type Settings = typeof settings.$inferSelect;

/**
 * Saves everything setup creates in one transaction, so a failure leaves no
 * half-finished account (BR-ACC-06).
 * @param now When setup finished, in milliseconds since the epoch.
 * @throws If a write fails; nothing is saved then.
 */
export const saveSetup = (db: Database, records: SetupRecords, now: number): void =>
  write(db, now, (w) => {
    w.insertRecord(settings, records.settings);
    w.insertRecord(categories, records.categories);
    w.insertRecord(periods, records.period);
    w.insertRecord(incomes, records.incomes);
    w.insertRecord(fixedExpenses, records.fixedExpenses);
    if (records.savingTarget) {
      w.insertRecord(savingTargets, records.savingTarget);
    }
  });

/**
 * Reads the account settings.
 * @returns The settings, or null before setup has finished (BR-ACC-06).
 */
export const readSettings = (db: Database): Settings | null =>
  db.select().from(settings).where(isNull(settings.deletedAt)).get() ?? null;

/** The account settings screens show amounts and charts with. */
export interface Account {
  /** The account currency (BR-SET-03); `USD` before setup has finished. */
  currency: CurrencyCode;
  /** How big purchases are spread on the charts (BR-SET-05); `daysLeft` before setup has finished. */
  bigPurchaseSpread: BigPurchaseSpread;
}

/**
 * Reads the account currency and how big purchases are spread.
 * @returns Them, or their defaults before setup has finished.
 */
export const readAccount = (db: Database): Account => {
  const row = db
    .select({ currency: settings.currency, bigPurchaseSpread: settings.bigPurchaseSpread })
    .from(settings)
    .where(isNull(settings.deletedAt))
    .get();
  return {
    currency: row?.currency ?? 'USD',
    bigPurchaseSpread: row?.bigPurchaseSpread ?? 'daysLeft',
  };
};

/**
 * Chooses how big purchases are spread on the charts (BR-SET-05). Daily
 * allowances and period results don't change.
 * @param now When the user changed it, in milliseconds since the epoch.
 */
export const setBigPurchaseSpread = (db: Database, spread: BigPurchaseSpread, now: number): void =>
  write(db, now, (w) => w.updateRecord(settings, { bigPurchaseSpread: spread }));

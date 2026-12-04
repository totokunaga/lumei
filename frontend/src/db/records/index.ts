// Reads and writes the account's records, by area. Every write goes through
// `write` (write.ts), which marks its rows pending, so the sync engine uploads
// them (BR-OFF-03, BR-OFF-04).

export { countFailedChanges, countPendingChanges } from './sync-state';
export type { SyncState } from './sync-state';
export { readAccount, readSettings, saveSetup, setBigPurchaseSpread } from './account';
export type { Account, Settings } from './account';
export {
  changeStartDay,
  ensureCurrentPeriod,
  readFirstPeriodStart,
  readNeighbourPeriods,
  readPeriod,
  readPeriodOn,
  saveSavingTarget,
} from './periods';
export {
  addFixedExpense,
  addIncome,
  deleteFixedExpense,
  deleteIncome,
  readFixedExpense,
  readIncome,
  reorderFixedExpenses,
  reorderIncomes,
  restoreFixedExpense,
  restoreIncome,
  updateFixedExpense,
  updateIncome,
} from './period-items';
export type { PeriodItemFields, StoredPeriodItem } from './period-items';
export { readPeriodItems, readPeriodRecords, readPeriodView } from './period-view';
export type { PeriodItems, PeriodView } from './period-view';
export {
  addExpense,
  deleteExpense,
  readExpense,
  readExpensesIn,
  restoreExpense,
  updateExpense,
} from './expenses';
export type { ListedExpense, NewExpense, StoredExpense } from './expenses';
export {
  addExtraIncome,
  deleteExtraIncome,
  readExtraIncome,
  restoreExtraIncome,
  updateExtraIncome,
} from './extra-income';
export type { ListedIncome, NewExtraIncome, StoredExtraIncome } from './extra-income';
export {
  addCategory,
  countCategoryExpenses,
  deleteCategory,
  readCategories,
  readCategory,
  readManagedCategories,
  readManagedCategory,
  renameCategories,
  reorderCategories,
  restoreCategory,
  setCategoryArchived,
  updateCategory,
} from './categories';
export type { Category, CategoryFields, ManagedCategories, ManagedCategory } from './categories';

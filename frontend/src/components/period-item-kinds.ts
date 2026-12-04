// The kinds of a period's items the user edits one at a time, planned income
// (BR-INC-01) and fixed expenses (BR-INC-02): what differs between them in
// their list (`PeriodItemList`) and their sheet (`PeriodItemForm`).
import type { ComponentType } from 'react';

import type { Database } from '@/db/client';
import {
  addFixedExpense,
  addIncome,
  type PeriodItemFields,
  type PeriodItems,
  reorderFixedExpenses,
  reorderIncomes,
  updateFixedExpense,
  updateIncome,
} from '@/db/records';
import type { CurrencyCode } from '@/domain/money';

import { deleteFixedExpenseWithUndo, deletePlannedIncomeWithUndo } from './delete-expense';
import { IncomeShare } from './income-share';

/** Each kind's texts (translation keys), items, routes, and writes. */
export const PERIOD_ITEM_KINDS = {
  income: {
    listTitle: 'budget.income.title',
    empty: 'plannedIncome.empty',
    addLabel: 'plannedIncome.add',
    addAccessibilityLabel: 'setup.income.add',
    title: 'plannedIncome.title',
    editTitle: 'plannedIncome.editTitle',
    placeholder: 'setup.income.placeholder',
    invalidAmount: 'plannedIncome.invalidAmount',
    failed: 'plannedIncome.failed',
    deleted: 'undo.plannedIncomeDeleted',
    repeats: 'payments',
    route: 'planned-income',
    items: (items: PeriodItems) => items.incomes,
    header: null,
    add: addIncome,
    update: updateIncome,
    reorder: reorderIncomes,
    deleteWithUndo: deletePlannedIncomeWithUndo,
  },
  fixedExpense: {
    listTitle: 'budget.fixedExpenses.title',
    empty: 'fixedExpense.empty',
    addLabel: 'fixedExpense.add',
    addAccessibilityLabel: 'setup.fixedExpenses.add',
    title: 'fixedExpense.title',
    editTitle: 'fixedExpense.editTitle',
    placeholder: 'setup.fixedExpenses.placeholder',
    invalidAmount: 'fixedExpense.invalidAmount',
    failed: 'fixedExpense.failed',
    deleted: 'undo.fixedExpenseDeleted',
    repeats: 'charges',
    route: 'fixed-expense',
    items: (items: PeriodItems) => items.fixedExpenses,
    header: IncomeShare,
    add: addFixedExpense,
    update: updateFixedExpense,
    reorder: reorderFixedExpenses,
    deleteWithUndo: deleteFixedExpenseWithUndo,
  },
} as const satisfies Record<
  string,
  {
    /** The list's title, e.g. "Planned income". */
    listTitle: string;
    /** What the list says without any item. */
    empty: string;
    /** The list's add button: what it shows, e.g. "Add", and what screen readers hear. */
    addLabel: string;
    addAccessibilityLabel: string;
    /** The sheet's titles for a new item and an edited one. */
    title: string;
    editTitle: string;
    /** An example name for a new item. */
    placeholder: string;
    invalidAmount: string;
    failed: string;
    /** What the undo banner says once an item is deleted. */
    deleted: string;
    /** Whether its repeat counts payments or charges (BR-INC-07). */
    repeats: 'payments' | 'charges';
    /** The segment of its sheets' routes, e.g. `/period/<id>/planned-income/new`. */
    route: 'planned-income' | 'fixed-expense';
    /** The period's items of this kind, in the user's order. */
    items: (items: PeriodItems) => PeriodItems['incomes'];
    /** Shown above the list, e.g. the fixed expenses' share of income; null for none. */
    header: ComponentType<{ items: PeriodItems; currency: CurrencyCode }> | null;
    add: (db: Database, periodId: string, item: PeriodItemFields, id: string, now: number) => void;
    update: (db: Database, id: string, item: PeriodItemFields, now: number) => void;
    /** Saves the items' new order, every ID in it (BR-INC-05). */
    reorder: (db: Database, periodId: string, ids: string[], now: number) => void;
    deleteWithUndo: (id: string, message: string) => boolean;
  }
>;

/** A kind of a period's item: planned income or a fixed expense. */
export type PeriodItemKind = keyof typeof PERIOD_ITEM_KINDS;

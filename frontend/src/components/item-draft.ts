// A period's planned income item or fixed expense as typed, in setup's lists
// (`ItemListForm`) and in its own sheet (`PeriodItemForm`).
import { z } from 'zod';

import type { PeriodItemFields } from '@/db/records';
import { type CurrencyCode, parseAmount } from '@/domain/money';

import { isInvalidRepeat, readRepeat, type RepeatDraft, repeatDraftSchema } from './repeat-fields';

/** An item as typed: the amount and the repeat's N stay text until it is saved. */
export interface ItemDraft {
  name: string;
  amount: string;
  note: string;
  /** Its repeat (BR-INC-07). */
  repeat: RepeatDraft;
}

/**
 * Checks whether an item has nothing typed in it, so a list can leave it out
 * rather than reject it.
 * @returns True if its name, amount, and note are blank.
 */
export const isBlankDraft = (draft: ItemDraft): boolean =>
  !draft.name.trim() && !draft.amount.trim() && !draft.note.trim();

/**
 * Builds the validation of an item as typed: a name (BR-INC-01, BR-INC-02),
 * an amount the currency allows, where 0 is allowed (BR-EXP-08, BR-INC-04),
 * and for a repeating one an N from 1 to 99 (BR-INC-07). Each issue sits at
 * its field, with a translation key under `setup.errors` as its message.
 * @param skipBlank Passes an item with nothing typed, which a list leaves out.
 * @returns A Zod schema for the item's fields.
 */
export const itemDraftSchema = (currency: CurrencyCode, { skipBlank = false } = {}) =>
  z
    .object({ name: z.string(), amount: z.string(), note: z.string(), repeat: repeatDraftSchema })
    .superRefine((draft, ctx) => {
      if (skipBlank && isBlankDraft(draft)) {
        return;
      }
      if (!draft.name.trim()) {
        ctx.addIssue({ code: 'custom', path: ['name'], message: 'nameRequired' });
      }
      if (parseAmount(draft.amount, currency, { allowZero: true }) === null) {
        ctx.addIssue({ code: 'custom', path: ['amount'], message: 'invalidAmount' });
      }
      if (isInvalidRepeat(draft.repeat)) {
        ctx.addIssue({ code: 'custom', path: ['repeat'], message: 'invalidRepeatEvery' });
      }
    });

/**
 * Reads an item as typed into what is saved: the name trimmed, the amount in
 * minor units, an empty note as null, and the repeat, null for none.
 * @returns The item's fields, without its icon; an amount that can't be read is 0.
 */
export const toItemFields = (
  draft: ItemDraft,
  currency: CurrencyCode,
): Omit<PeriodItemFields, 'icon'> => ({
  name: draft.name.trim(),
  amount: parseAmount(draft.amount, currency, { allowZero: true }) ?? 0,
  note: draft.note.trim() || null,
  repeat: readRepeat(draft.repeat),
});

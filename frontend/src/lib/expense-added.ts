// Tells the home screen that the user has just recorded an expense, so that
// coming back to it shows today's card take the expense in (BR-DSH-04).

let added = false;

/** Notes that a new expense was just saved, for the home screen to show next. */
export const announceExpenseAdded = (): void => {
  added = true;
};

/**
 * Reads whether an expense was saved since the last call, and forgets it.
 * @returns True once after each `announceExpenseAdded`.
 */
export const takeExpenseAdded = (): boolean => {
  const was = added;
  added = false;
  return was;
};

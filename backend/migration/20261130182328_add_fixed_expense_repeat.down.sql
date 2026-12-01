-- Migration Down
-- Description: Drop the repeat of fixed expenses.

BEGIN;

ALTER TABLE fixed_expenses
    DROP CONSTRAINT fixed_expenses_repeat_unit_check,
    DROP CONSTRAINT fixed_expenses_repeat_every_check,
    DROP CONSTRAINT fixed_expenses_repeat_whole_check,
    DROP COLUMN repeat_from,
    DROP COLUMN repeat_unit,
    DROP COLUMN repeat_every;

COMMIT;

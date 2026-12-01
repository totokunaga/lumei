-- Migration Down
-- Description: Drop the icon of fixed expenses.

BEGIN;

ALTER TABLE fixed_expenses
    DROP CONSTRAINT fixed_expenses_icon_check,
    DROP COLUMN icon;

COMMIT;

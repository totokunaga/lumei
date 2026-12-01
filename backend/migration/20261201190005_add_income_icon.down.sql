-- Migration Down
-- Description: Drop the icon of planned income items.

BEGIN;

ALTER TABLE incomes
    DROP CONSTRAINT incomes_icon_check,
    DROP COLUMN icon;

COMMIT;

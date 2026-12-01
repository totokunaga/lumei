-- Migration Down
-- Description: Drop the note and repeat of planned income items.

BEGIN;

ALTER TABLE incomes
    DROP CONSTRAINT incomes_repeat_unit_check,
    DROP CONSTRAINT incomes_repeat_every_check,
    DROP CONSTRAINT incomes_repeat_whole_check,
    DROP COLUMN repeat_from,
    DROP COLUMN repeat_unit,
    DROP COLUMN repeat_every,
    DROP COLUMN note;

COMMIT;

-- Migration Up
-- Description: Let a fixed expense repeat every so many days, weeks, or months from its first charge (BR-INC-07).

BEGIN;

-- All three are null for a fixed expense charged once in each period. All
-- three are set for one charged on repeat_from, then every repeat_every
-- repeat_units after it.
ALTER TABLE fixed_expenses
    ADD COLUMN repeat_every integer,
    ADD COLUMN repeat_unit  text,
    ADD COLUMN repeat_from  date,
    ADD CONSTRAINT fixed_expenses_repeat_whole_check
        CHECK (num_nulls(repeat_every, repeat_unit, repeat_from) IN (0, 3)),
    ADD CONSTRAINT fixed_expenses_repeat_every_check CHECK (repeat_every BETWEEN 1 AND 99),
    ADD CONSTRAINT fixed_expenses_repeat_unit_check CHECK (repeat_unit IN ('day', 'week', 'month'));

COMMIT;

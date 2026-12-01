-- Migration Up
-- Description: Give planned income items a note, and let them repeat every so many days, weeks, or months from their first payment, as fixed expenses do (BR-INC-07).

BEGIN;

-- All three repeat columns are null for an item paid once in each period. All
-- three are set for one paid on repeat_from, then every repeat_every
-- repeat_units after it.
ALTER TABLE incomes
    ADD COLUMN note         text,
    ADD COLUMN repeat_every integer,
    ADD COLUMN repeat_unit  text,
    ADD COLUMN repeat_from  date,
    ADD CONSTRAINT incomes_repeat_whole_check
        CHECK (num_nulls(repeat_every, repeat_unit, repeat_from) IN (0, 3)),
    ADD CONSTRAINT incomes_repeat_every_check CHECK (repeat_every BETWEEN 1 AND 99),
    ADD CONSTRAINT incomes_repeat_unit_check CHECK (repeat_unit IN ('day', 'week', 'month'));

COMMIT;

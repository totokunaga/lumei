-- Migration Up
-- Description: Let each planned income item have an emoji icon, null for the default 💰, as fixed expenses do.

BEGIN;

-- Null shows the default icon. Like a category's emoji, a set icon is never
-- empty.
ALTER TABLE incomes
    ADD COLUMN icon text,
    ADD CONSTRAINT incomes_icon_check CHECK (icon <> '');

COMMIT;

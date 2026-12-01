-- Migration Up
-- Description: Let each fixed expense have an emoji icon, null for the default 💰.

BEGIN;

-- Null shows the default icon. Like a category's emoji, a set icon is never
-- empty.
ALTER TABLE fixed_expenses
    ADD COLUMN icon text,
    ADD CONSTRAINT fixed_expenses_icon_check CHECK (icon <> '');

COMMIT;

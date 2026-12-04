CREATE INDEX `categories_pending` ON `categories` (`updated_at`) WHERE pending = 1;--> statement-breakpoint
CREATE INDEX `expenses_category_id` ON `expenses` (`category_id`);--> statement-breakpoint
CREATE INDEX `expenses_pending` ON `expenses` (`updated_at`) WHERE pending = 1;--> statement-breakpoint
CREATE INDEX `extra_incomes_pending` ON `extra_incomes` (`updated_at`) WHERE pending = 1;--> statement-breakpoint
CREATE INDEX `fixed_expenses_period_id` ON `fixed_expenses` (`period_id`);--> statement-breakpoint
CREATE INDEX `fixed_expenses_pending` ON `fixed_expenses` (`updated_at`) WHERE pending = 1;--> statement-breakpoint
CREATE INDEX `incomes_period_id` ON `incomes` (`period_id`);--> statement-breakpoint
CREATE INDEX `incomes_pending` ON `incomes` (`updated_at`) WHERE pending = 1;--> statement-breakpoint
CREATE INDEX `periods_pending` ON `periods` (`updated_at`) WHERE pending = 1;--> statement-breakpoint
CREATE INDEX `saving_targets_period_id` ON `saving_targets` (`period_id`);--> statement-breakpoint
CREATE INDEX `saving_targets_pending` ON `saving_targets` (`updated_at`) WHERE pending = 1;--> statement-breakpoint
CREATE INDEX `settings_pending` ON `settings` (`updated_at`) WHERE pending = 1;
ALTER TABLE `early_access` ADD `last_hook_name` text;--> statement-breakpoint
ALTER TABLE `early_access` ADD `last_hook_status` text;--> statement-breakpoint
ALTER TABLE `early_access` ADD `last_hook_error` text;--> statement-breakpoint
ALTER TABLE `early_access` ADD `last_hook_at` integer;--> statement-breakpoint
ALTER TABLE `early_access` ADD `last_hook_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `last_hook_name` text;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `last_hook_status` text;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `last_hook_error` text;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `last_hook_at` integer;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `last_hook_attempts` integer DEFAULT 0 NOT NULL;
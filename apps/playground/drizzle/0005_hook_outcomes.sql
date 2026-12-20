ALTER TABLE `early_access` ADD `last_hook_name` text;--> statement-breakpoint
ALTER TABLE `early_access` ADD `last_hook_status` text;--> statement-breakpoint
ALTER TABLE `early_access` ADD `last_hook_error` text;--> statement-breakpoint
ALTER TABLE `early_access` ADD `last_hook_at` integer;--> statement-breakpoint
ALTER TABLE `early_access` ADD `last_hook_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `earlyAccess_lastHookStatus_idx` ON `early_access` (`last_hook_status`);--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `last_hook_name` text;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `last_hook_status` text;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `last_hook_error` text;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `last_hook_at` integer;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `last_hook_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `waitlistEntry_lastHookStatus_idx` ON `waitlist_entry` (`last_hook_status`);
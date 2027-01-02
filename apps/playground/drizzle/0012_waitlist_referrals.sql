ALTER TABLE `waitlist_entry` ADD `referral_code` text;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `referrer_id` text;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `referral_count` integer DEFAULT 0;--> statement-breakpoint
ALTER TABLE `waitlist_entry` ADD `referral_credited_at` integer;--> statement-breakpoint
CREATE UNIQUE INDEX `waitlist_entry_referral_code_unique` ON `waitlist_entry` (`referral_code`);--> statement-breakpoint
CREATE INDEX `waitlistEntry_referrerId_idx` ON `waitlist_entry` (`referrer_id`);--> statement-breakpoint
CREATE INDEX `waitlistEntry_status_referralCount_position_idx` ON `waitlist_entry` (`status`,`referral_count`,`position`);
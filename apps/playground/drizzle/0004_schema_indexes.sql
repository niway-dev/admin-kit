ALTER TABLE `earlyAccess` RENAME TO `early_access`;--> statement-breakpoint
ALTER TABLE `waitlistEntry` RENAME TO `waitlist_entry`;--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_early_access` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`feature` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`note` text,
	`request_key` text NOT NULL,
	`created_at` integer NOT NULL,
	`decided_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
INSERT INTO `__new_early_access`("id", "user_id", "feature", "status", "note", "request_key", "created_at", "decided_at") SELECT "id", "user_id", "feature", "status", "note", "request_key", "created_at", "decided_at" FROM `early_access`;--> statement-breakpoint
DROP TABLE `early_access`;--> statement-breakpoint
ALTER TABLE `__new_early_access` RENAME TO `early_access`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE UNIQUE INDEX `early_access_request_key_unique` ON `early_access` (`request_key`);--> statement-breakpoint
CREATE INDEX `earlyAccess_status_createdAt_idx` ON `early_access` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `earlyAccess_userId_idx` ON `early_access` (`user_id`);--> statement-breakpoint
CREATE INDEX `earlyAccess_feature_idx` ON `early_access` (`feature`);--> statement-breakpoint
CREATE INDEX `earlyAccess_createdAt_idx` ON `early_access` (`created_at`);--> statement-breakpoint
CREATE INDEX `earlyAccess_decidedAt_idx` ON `early_access` (`decided_at`);--> statement-breakpoint
CREATE TABLE `__new_waitlist_entry` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`source` text,
	`locale` text,
	`status` text DEFAULT 'pending' NOT NULL,
	`position` integer NOT NULL,
	`user_id` text,
	`company` text,
	`created_at` integer NOT NULL,
	`decided_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
INSERT INTO `__new_waitlist_entry`("id", "email", "source", "locale", "status", "position", "user_id", "company", "created_at", "decided_at") SELECT "id", "email", "source", "locale", "status", "position", "user_id", "company", "created_at", "decided_at" FROM `waitlist_entry`;--> statement-breakpoint
DROP TABLE `waitlist_entry`;--> statement-breakpoint
ALTER TABLE `__new_waitlist_entry` RENAME TO `waitlist_entry`;--> statement-breakpoint
CREATE UNIQUE INDEX `waitlist_entry_email_unique` ON `waitlist_entry` (`email`);--> statement-breakpoint
CREATE INDEX `waitlistEntry_status_position_idx` ON `waitlist_entry` (`status`,`position`);--> statement-breakpoint
CREATE INDEX `waitlistEntry_source_idx` ON `waitlist_entry` (`source`);--> statement-breakpoint
CREATE INDEX `waitlistEntry_locale_idx` ON `waitlist_entry` (`locale`);--> statement-breakpoint
CREATE INDEX `waitlistEntry_position_idx` ON `waitlist_entry` (`position`);--> statement-breakpoint
CREATE INDEX `waitlistEntry_userId_idx` ON `waitlist_entry` (`user_id`);--> statement-breakpoint
CREATE INDEX `waitlistEntry_createdAt_idx` ON `waitlist_entry` (`created_at`);--> statement-breakpoint
CREATE INDEX `waitlistEntry_decidedAt_idx` ON `waitlist_entry` (`decided_at`);
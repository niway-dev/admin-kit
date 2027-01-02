CREATE TABLE `banner` (
	`id` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`draft` text NOT NULL,
	`published` text,
	`revision` integer NOT NULL,
	`version` integer NOT NULL,
	`live_until` integer,
	`published_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`created_by` text,
	`updated_by` text
);
--> statement-breakpoint
CREATE INDEX `banner_state_idx` ON `banner` (`state`);--> statement-breakpoint
CREATE INDEX `banner_createdAt_idx` ON `banner` (`created_at`);--> statement-breakpoint
CREATE INDEX `banner_state_liveUntil_idx` ON `banner` (`state`,`live_until`);--> statement-breakpoint
CREATE TABLE `bannerDismissal` (
	`id` text PRIMARY KEY NOT NULL,
	`dismissal_key` text NOT NULL,
	`banner_id` text NOT NULL,
	`user_id` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`banner_id`) REFERENCES `banner`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `bannerDismissal_dismissal_key_unique` ON `bannerDismissal` (`dismissal_key`);--> statement-breakpoint
CREATE INDEX `bannerDismissal_bannerId_idx` ON `bannerDismissal` (`banner_id`);--> statement-breakpoint
CREATE INDEX `bannerDismissal_userId_idx` ON `bannerDismissal` (`user_id`);
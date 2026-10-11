CREATE TABLE `waitlistEntry` (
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
CREATE UNIQUE INDEX `waitlistEntry_email_unique` ON `waitlistEntry` (`email`);
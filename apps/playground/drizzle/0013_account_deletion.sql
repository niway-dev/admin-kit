CREATE TABLE `peopleDeletion` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`actor_id` text NOT NULL,
	`status` text NOT NULL,
	`stage` text,
	`version` integer DEFAULT 1 NOT NULL,
	`records` text,
	`lease_until` integer,
	`created_at` integer NOT NULL,
	`completed_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `peopleDeletion_user_id_unique` ON `peopleDeletion` (`user_id`);--> statement-breakpoint
CREATE INDEX `peopleDeletion_status_createdAt_idx` ON `peopleDeletion` (`status`,`created_at`);--> statement-breakpoint
ALTER TABLE `peopleInvitation` ADD `accepted_user_id` text;--> statement-breakpoint
CREATE INDEX `peopleInvitation_acceptedUserId_idx` ON `peopleInvitation` (`accepted_user_id`);
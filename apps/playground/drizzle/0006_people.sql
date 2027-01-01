CREATE TABLE `peopleInvitation` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`status` text DEFAULT 'pending' NOT NULL,
	`invited_by` text,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	`accepted_at` integer,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `peopleInvitation_email_unique` ON `peopleInvitation` (`email`);--> statement-breakpoint
CREATE INDEX `peopleInvitation_status_createdAt_idx` ON `peopleInvitation` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `peopleInvitation_createdAt_idx` ON `peopleInvitation` (`created_at`);
CREATE TABLE `invitation` (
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
CREATE UNIQUE INDEX `invitation_email_unique` ON `invitation` (`email`);--> statement-breakpoint
CREATE INDEX `invitation_status_createdAt_idx` ON `invitation` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `invitation_createdAt_idx` ON `invitation` (`created_at`);
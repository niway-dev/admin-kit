CREATE TABLE `featureGrant` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`source` text NOT NULL,
	`decided_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `featureGrant_userId_key_uidx` ON `featureGrant` (`user_id`,`key`);--> statement-breakpoint
CREATE TABLE `featureState` (
	`id` text PRIMARY KEY NOT NULL,
	`key` text NOT NULL,
	`mode` text DEFAULT 'targeted' NOT NULL,
	`opt_in_allowed` integer DEFAULT false NOT NULL,
	`updated_by` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `featureState_key_unique` ON `featureState` (`key`);
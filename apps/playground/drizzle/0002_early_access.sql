CREATE TABLE `earlyAccess` (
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
CREATE UNIQUE INDEX `earlyAccess_request_key_unique` ON `earlyAccess` (`request_key`);
CREATE TABLE `peopleSegment` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`status` text NOT NULL,
	`search` text,
	`tag_ids` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `peopleSegment_name_key_unique` ON `peopleSegment` (`name_key`);--> statement-breakpoint
CREATE TABLE `peopleTag` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`name_key` text NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `peopleTag_name_key_unique` ON `peopleTag` (`name_key`);--> statement-breakpoint
CREATE TABLE `peopleUserTag` (
	`id` text PRIMARY KEY NOT NULL,
	`tag_id` text NOT NULL,
	`user_id` text NOT NULL,
	`membership_key` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`tag_id`) REFERENCES `peopleTag`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `peopleUserTag_membership_key_unique` ON `peopleUserTag` (`membership_key`);--> statement-breakpoint
CREATE INDEX `peopleUserTag_tagId_idx` ON `peopleUserTag` (`tag_id`);--> statement-breakpoint
CREATE INDEX `peopleUserTag_userId_idx` ON `peopleUserTag` (`user_id`);
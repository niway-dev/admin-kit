CREATE TABLE `feedbackItem` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`category` text,
	`status` text DEFAULT 'open' NOT NULL,
	`published` integer DEFAULT false NOT NULL,
	`public_title` text,
	`public_body` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`published_at` integer,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `feedbackItem_userId_idx` ON `feedbackItem` (`user_id`);--> statement-breakpoint
CREATE INDEX `feedbackItem_category_idx` ON `feedbackItem` (`category`);--> statement-breakpoint
CREATE INDEX `feedbackItem_status_idx` ON `feedbackItem` (`status`);--> statement-breakpoint
CREATE INDEX `feedbackItem_published_idx` ON `feedbackItem` (`published`);--> statement-breakpoint
CREATE INDEX `feedbackItem_createdAt_idx` ON `feedbackItem` (`created_at`);--> statement-breakpoint
CREATE INDEX `feedbackItem_publishedAt_idx` ON `feedbackItem` (`published_at`);--> statement-breakpoint
CREATE TABLE `feedbackVote` (
	`id` text PRIMARY KEY NOT NULL,
	`item_id` text NOT NULL,
	`user_id` text NOT NULL,
	`vote_key` text NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`item_id`) REFERENCES `feedbackItem`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `feedbackVote_vote_key_unique` ON `feedbackVote` (`vote_key`);--> statement-breakpoint
CREATE INDEX `feedbackVote_itemId_idx` ON `feedbackVote` (`item_id`);--> statement-breakpoint
CREATE INDEX `feedbackVote_userId_idx` ON `feedbackVote` (`user_id`);--> statement-breakpoint
CREATE INDEX `feedbackVote_createdAt_idx` ON `feedbackVote` (`created_at`);
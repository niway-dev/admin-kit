CREATE TABLE `peopleInviteCode` (
	`id` text PRIMARY KEY NOT NULL,
	`code_hash` text NOT NULL,
	`label` text,
	`max_uses` integer NOT NULL,
	`created_by` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer,
	`revoked_at` integer,
	`revoked_by` text,
	`claims` text NOT NULL,
	`version` integer DEFAULT 1 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `peopleInviteCode_code_hash_unique` ON `peopleInviteCode` (`code_hash`);--> statement-breakpoint
CREATE INDEX `peopleInviteCode_createdAt_idx` ON `peopleInviteCode` (`created_at`);
CREATE TABLE `practice_cards` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`topic` text,
	`question` text NOT NULL,
	`options` text NOT NULL,
	`answer` integer NOT NULL,
	`why` text,
	`streak` integer DEFAULT 0 NOT NULL,
	`due_at` integer NOT NULL,
	`told_at` integer,
	CONSTRAINT `fk_practice_cards_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `scheduled_items` ADD `live` text;--> statement-breakpoint
CREATE INDEX `practice_cards_due` ON `practice_cards` (`user_id`,`due_at`);
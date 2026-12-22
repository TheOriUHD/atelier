CREATE TABLE `drafts` (
	`user_id` text NOT NULL,
	`key` text NOT NULL,
	`text` text NOT NULL,
	`attachments` text NOT NULL,
	`at` integer NOT NULL,
	CONSTRAINT `drafts_pk` PRIMARY KEY(`user_id`, `key`),
	CONSTRAINT `fk_drafts_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `phones` (
	`token` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`auth_session_id` text,
	`key` text NOT NULL,
	`sandbox` integer NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_phones_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_phones_auth_session_id_auth_sessions_id_fk` FOREIGN KEY (`auth_session_id`) REFERENCES `auth_sessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `reading_marks` (
	`user_id` text NOT NULL,
	`session_id` text NOT NULL,
	`message_id` text NOT NULL,
	`at` integer NOT NULL,
	CONSTRAINT `reading_marks_pk` PRIMARY KEY(`user_id`, `session_id`),
	CONSTRAINT `fk_reading_marks_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `saved_prompts` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`name` text NOT NULL,
	`text` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_saved_prompts_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
ALTER TABLE `sessions` ADD `remind_at` integer;--> statement-breakpoint
CREATE INDEX `phones_user` ON `phones` (`user_id`);--> statement-breakpoint
CREATE INDEX `saved_prompts_user` ON `saved_prompts` (`user_id`);
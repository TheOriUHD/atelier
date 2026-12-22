CREATE TABLE `push_subscriptions` (
	`endpoint` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`auth_session_id` text,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_push_subscriptions_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_push_subscriptions_auth_session_id_auth_sessions_id_fk` FOREIGN KEY (`auth_session_id`) REFERENCES `auth_sessions`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `scheduled_items` (
	`id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`kind` text NOT NULL,
	`title` text NOT NULL,
	`prompt` text NOT NULL,
	`when_json` text NOT NULL,
	`time_zone` text NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`session_id` text,
	`model` text,
	`notify` integer DEFAULT true NOT NULL,
	`next_at` integer,
	`last_at` integer,
	`last_result` text,
	`last_error` text,
	`runs` integer DEFAULT 0 NOT NULL,
	`failures` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	CONSTRAINT `fk_scheduled_items_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE,
	CONSTRAINT `fk_scheduled_items_session_id_sessions_id_fk` FOREIGN KEY (`session_id`) REFERENCES `sessions`(`id`) ON DELETE SET NULL
);
--> statement-breakpoint
ALTER TABLE `users` ADD `time_zone` text;--> statement-breakpoint
CREATE INDEX `push_subscriptions_user` ON `push_subscriptions` (`user_id`);--> statement-breakpoint
CREATE INDEX `scheduled_items_due` ON `scheduled_items` (`status`,`next_at`);--> statement-breakpoint
CREATE INDEX `scheduled_items_user` ON `scheduled_items` (`user_id`);
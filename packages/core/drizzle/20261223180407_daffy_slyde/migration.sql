CREATE TABLE `widget_offers` (
	`session_id` text PRIMARY KEY,
	`user_id` text NOT NULL,
	`at` integer NOT NULL,
	CONSTRAINT `fk_widget_offers_user_id_users_id_fk` FOREIGN KEY (`user_id`) REFERENCES `users`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE INDEX `widget_offers_user` ON `widget_offers` (`user_id`,`at`);
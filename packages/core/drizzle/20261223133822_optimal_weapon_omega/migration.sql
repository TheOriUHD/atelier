CREATE TABLE `widget_states` (
	`artifact_id` text PRIMARY KEY,
	`state` text,
	`state_at` integer DEFAULT 0 NOT NULL,
	`feed` text,
	`feed_at` integer DEFAULT 0 NOT NULL,
	`asked_on` text,
	`asked` integer DEFAULT 0 NOT NULL,
	CONSTRAINT `fk_widget_states_artifact_id_artifacts_id_fk` FOREIGN KEY (`artifact_id`) REFERENCES `artifacts`(`id`) ON DELETE CASCADE
);

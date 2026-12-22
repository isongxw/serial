CREATE TABLE `serial_ai_summary_settings` (
	`id` text PRIMARY KEY NOT NULL,
	`user_id` text NOT NULL,
	`base_url` text(512) NOT NULL,
	`model` text(256) NOT NULL,
	`api_key_encrypted` text,
	`api_key_last4` text(8),
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`user_id`) REFERENCES `serial_user`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `serial_ai_summary_settings_user_id_unique` ON `serial_ai_summary_settings` (`user_id`);
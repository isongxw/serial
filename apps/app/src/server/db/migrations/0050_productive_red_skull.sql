CREATE TABLE `serial_podcast_transcript` (
	`id` text PRIMARY KEY NOT NULL,
	`feed_item_id` text NOT NULL,
	`status` text DEFAULT 'queued' NOT NULL,
	`progress` integer DEFAULT 0 NOT NULL,
	`model` text,
	`language` text,
	`duration_seconds` integer DEFAULT 0 NOT NULL,
	`transcript_text` text,
	`segments_json` text,
	`summary` text,
	`summary_model` text,
	`error` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	FOREIGN KEY (`feed_item_id`) REFERENCES `serial_feed_item`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `serial_podcast_transcript_feed_item_id_unique` ON `serial_podcast_transcript` (`feed_item_id`);
CREATE TABLE `source_photos` (
	`id` text PRIMARY KEY NOT NULL,
	`label` text NOT NULL,
	`r2_key` text NOT NULL,
	`width_px` integer NOT NULL,
	`height_px` integer NOT NULL,
	`elements_count` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`archived_at` integer
);

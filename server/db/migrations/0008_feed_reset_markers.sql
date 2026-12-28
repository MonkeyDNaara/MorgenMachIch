ALTER TABLE "app_settings" ADD COLUMN "data_reset_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app_settings" ADD COLUMN "training_reset_at" timestamp with time zone;
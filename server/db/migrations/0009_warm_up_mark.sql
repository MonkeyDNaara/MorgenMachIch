ALTER TABLE "trainings" ADD COLUMN "is_warmup" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "workouts" ADD COLUMN "is_warmup" boolean DEFAULT false NOT NULL;
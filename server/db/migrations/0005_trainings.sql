CREATE TABLE "training_exercises" (
	"id" uuid PRIMARY KEY NOT NULL,
	"training_id" uuid NOT NULL,
	"exercise_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"reps" integer,
	"weight_kg" numeric(6, 2),
	CONSTRAINT "training_exercises_numbers_valid" CHECK ("training_exercises"."position" >= 0 and coalesce("training_exercises"."reps", 0) >= 0 and coalesce("training_exercises"."weight_kg", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "trainings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"format" "workout_format" NOT NULL,
	"work_s" integer,
	"rest_s" integer,
	"rounds" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"source" "record_source" DEFAULT 'ui' NOT NULL,
	CONSTRAINT "trainings_numbers_positive" CHECK (coalesce("trainings"."work_s", 1) > 0 and coalesce("trainings"."rest_s", 0) >= 0 and coalesce("trainings"."rounds", 1) > 0)
);
--> statement-breakpoint
ALTER TABLE "workouts" ADD COLUMN "training_id" uuid;--> statement-breakpoint
ALTER TABLE "training_exercises" ADD CONSTRAINT "training_exercises_training_id_trainings_id_fk" FOREIGN KEY ("training_id") REFERENCES "public"."trainings"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "training_exercises" ADD CONSTRAINT "training_exercises_exercise_id_exercises_id_fk" FOREIGN KEY ("exercise_id") REFERENCES "public"."exercises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trainings" ADD CONSTRAINT "trainings_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "neon_auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "training_exercises_position_uq" ON "training_exercises" USING btree ("training_id","position");--> statement-breakpoint
CREATE INDEX "training_exercises_exercise_idx" ON "training_exercises" USING btree ("exercise_id");--> statement-breakpoint
CREATE INDEX "trainings_user_idx" ON "trainings" USING btree ("user_id") WHERE "trainings"."deleted_at" is null;--> statement-breakpoint
ALTER TABLE "workouts" ADD CONSTRAINT "workouts_training_id_trainings_id_fk" FOREIGN KEY ("training_id") REFERENCES "public"."trainings"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "workouts_training_idx" ON "workouts" USING btree ("training_id");
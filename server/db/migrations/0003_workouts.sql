CREATE TYPE "public"."exercise_kind" AS ENUM('strength', 'bodyweight', 'cardio');--> statement-breakpoint
CREATE TYPE "public"."workout_format" AS ENUM('sets', 'circuit', 'emom', 'flow');--> statement-breakpoint
CREATE TYPE "public"."workout_status" AS ENUM('draft', 'completed');--> statement-breakpoint
CREATE TABLE "exercises" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"name" text NOT NULL,
	"kind" "exercise_kind" DEFAULT 'strength' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"source" "record_source" DEFAULT 'ui' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workout_sets" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workout_id" uuid NOT NULL,
	"exercise_id" uuid NOT NULL,
	"round" integer NOT NULL,
	"position" integer NOT NULL,
	"reps" integer,
	"weight_kg" numeric(6, 2),
	"duration_s" integer,
	"distance_m" integer,
	CONSTRAINT "workout_sets_numbers_valid" CHECK ("workout_sets"."round" >= 1 and "workout_sets"."position" >= 0 and coalesce("workout_sets"."reps", 0) >= 0 and coalesce("workout_sets"."weight_kg", 0) >= 0 and coalesce("workout_sets"."duration_s", 0) >= 0 and coalesce("workout_sets"."distance_m", 0) >= 0)
);
--> statement-breakpoint
CREATE TABLE "workouts" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"title" text,
	"format" "workout_format" NOT NULL,
	"status" "workout_status" DEFAULT 'draft' NOT NULL,
	"work_s" integer,
	"rest_s" integer,
	"rounds" integer,
	"duration_min" integer,
	"notes" text,
	"completed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	"source" "record_source" DEFAULT 'ui' NOT NULL,
	CONSTRAINT "workouts_completed_has_time" CHECK (("workouts"."status" = 'completed') = ("workouts"."completed_at" is not null)),
	CONSTRAINT "workouts_numbers_positive" CHECK (coalesce("workouts"."work_s", 1) > 0 and coalesce("workouts"."rest_s", 0) >= 0 and coalesce("workouts"."rounds", 1) > 0 and coalesce("workouts"."duration_min", 0) >= 0)
);
--> statement-breakpoint
ALTER TABLE "exercises" ADD CONSTRAINT "exercises_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "neon_auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workout_sets" ADD CONSTRAINT "workout_sets_workout_id_workouts_id_fk" FOREIGN KEY ("workout_id") REFERENCES "public"."workouts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workout_sets" ADD CONSTRAINT "workout_sets_exercise_id_exercises_id_fk" FOREIGN KEY ("exercise_id") REFERENCES "public"."exercises"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workouts" ADD CONSTRAINT "workouts_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "neon_auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "exercises_user_idx" ON "exercises" USING btree ("user_id") WHERE "exercises"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "exercises_user_updated_idx" ON "exercises" USING btree ("user_id","updated_at");--> statement-breakpoint
CREATE UNIQUE INDEX "workout_sets_slot_uq" ON "workout_sets" USING btree ("workout_id","round","position");--> statement-breakpoint
CREATE INDEX "workout_sets_exercise_idx" ON "workout_sets" USING btree ("exercise_id");--> statement-breakpoint
CREATE INDEX "workouts_user_date_idx" ON "workouts" USING btree ("user_id","date") WHERE "workouts"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "workouts_user_updated_idx" ON "workouts" USING btree ("user_id","updated_at");
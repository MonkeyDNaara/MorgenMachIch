CREATE TYPE "public"."dashboard_action" AS ENUM('create_task', 'move_to_today', 'confirm_done', 'confirm_check');--> statement-breakpoint
CREATE TYPE "public"."dashboard_kind" AS ENUM('review', 'learning', 'note', 'important', 'suggestion', 'waiting');--> statement-breakpoint
CREATE TYPE "public"."dashboard_source" AS ENUM('work', 'improvement', 'manager', 'ui');--> statement-breakpoint
CREATE TYPE "public"."dashboard_state" AS ENUM('open', 'accepted', 'dismissed');--> statement-breakpoint
CREATE TABLE "dashboard_entries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"date" date NOT NULL,
	"kind" "dashboard_kind" NOT NULL,
	"source" "dashboard_source" NOT NULL,
	"title" text,
	"body" text NOT NULL,
	"item_key" text,
	"position" integer,
	"reason" text,
	"action" "dashboard_action",
	"task_id" uuid,
	"state" "dashboard_state",
	"decided_at" timestamp with time zone,
	"previous_due" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "dashboard_entries_body_length" CHECK (char_length("dashboard_entries"."body") <= 4000),
	CONSTRAINT "dashboard_entries_item_fields" CHECK (case when "dashboard_entries"."kind" in ('suggestion', 'waiting') then num_nulls("dashboard_entries"."item_key", "dashboard_entries"."position", "dashboard_entries"."reason", "dashboard_entries"."action", "dashboard_entries"."state") = 0 else num_nonnulls("dashboard_entries"."item_key", "dashboard_entries"."position", "dashboard_entries"."reason", "dashboard_entries"."action", "dashboard_entries"."state", "dashboard_entries"."task_id", "dashboard_entries"."decided_at", "dashboard_entries"."previous_due") = 0 end),
	CONSTRAINT "dashboard_entries_decided_has_time" CHECK (("dashboard_entries"."decided_at" is not null) = (coalesce("dashboard_entries"."state", 'open') <> 'open'))
);
--> statement-breakpoint
ALTER TABLE "dashboard_entries" ADD CONSTRAINT "dashboard_entries_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "neon_auth"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "dashboard_entries_user_date_idx" ON "dashboard_entries" USING btree ("user_id","date") WHERE "dashboard_entries"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "dashboard_entries_daily_uq" ON "dashboard_entries" USING btree ("user_id","date","kind") WHERE "dashboard_entries"."kind" in ('review', 'learning') and "dashboard_entries"."deleted_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "dashboard_entries_item_uq" ON "dashboard_entries" USING btree ("user_id","kind","item_key") WHERE "dashboard_entries"."item_key" is not null and "dashboard_entries"."deleted_at" is null;
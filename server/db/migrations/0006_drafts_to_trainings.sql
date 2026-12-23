-- Data migration (#572): the training page lists trainings instead of sessions, so every open
-- draft without a training becomes one. Name: the draft's title, or its format and day
-- ("Circuit 12 Dec"); a name that is taken gets " (2)", " (3)" … (compared trimmed, case ignored,
-- like `normalizeTrainingName`). The draft itself is soft-deleted, its row and sets stay.
DO $$
DECLARE
  draft record;
  base text;
  candidate text;
  n integer;
  exercise_count integer;
  round_count integer;
  new_id uuid;
BEGIN
  FOR draft IN
    SELECT * FROM "workouts"
    WHERE "status" = 'draft' AND "training_id" IS NULL AND "deleted_at" IS NULL
    ORDER BY "created_at", "id"
    -- The app stays live: a session that is completed right now is waited for, then skipped.
    FOR UPDATE
  LOOP
    base := coalesce(
      nullif(btrim(draft."title"), ''),
      CASE draft."format"
        WHEN 'sets' THEN 'Sets' WHEN 'circuit' THEN 'Circuit' WHEN 'emom' THEN 'EMOM' ELSE 'Flow'
      END || to_char(draft."date", ' DD Mon')
    );
    candidate := base;
    n := 1;
    WHILE EXISTS (
      SELECT 1 FROM "trainings"
      WHERE "user_id" = draft."user_id" AND "deleted_at" IS NULL
        AND lower(btrim("name")) = lower(candidate)
    ) LOOP
      n := n + 1;
      -- A name has at most 80 characters.
      candidate := rtrim(left(base, 80 - length(' (' || n || ')'))) || ' (' || n || ')';
    END LOOP;

    new_id := gen_random_uuid();
    SELECT least(count(DISTINCT "exercise_id"), 50), max("round")
    INTO exercise_count, round_count
    FROM "workout_sets" WHERE "workout_id" = draft."id";

    INSERT INTO "trainings"
      ("id", "user_id", "name", "format", "work_s", "rest_s", "rounds", "created_at", "source")
    VALUES (
      new_id, draft."user_id", candidate, draft."format", draft."work_s", draft."rest_s",
      -- Without a number the highest round of the sets counts; without sets it stays empty
      -- (`least` alone would ignore the NULL). Above 100 rounds, or 500 rounds times exercises,
      -- the app could not read the training.
      CASE WHEN coalesce(draft."rounds", round_count) IS NOT NULL THEN
        least(coalesce(draft."rounds", round_count), 100, 500 / greatest(exercise_count, 1))
      END,
      draft."created_at", draft."source"
    );

    -- One value per exercise for all rounds: the heaviest set counts, with its reps.
    INSERT INTO "training_exercises"
      ("id", "training_id", "exercise_id", "position", "reps", "weight_kg")
    SELECT gen_random_uuid(), new_id, "exercise_id", "place" - 1, "reps", "weight_kg"
    FROM (
      SELECT "exercise_id", "reps", "weight_kg",
        row_number() OVER (ORDER BY "first_position", "exercise_id") AS "place"
      FROM (
        SELECT DISTINCT ON ("exercise_id") "exercise_id", "reps", "weight_kg",
          min("position") OVER (PARTITION BY "exercise_id") AS "first_position"
        FROM "workout_sets"
        WHERE "workout_id" = draft."id"
        ORDER BY "exercise_id", "weight_kg" DESC NULLS LAST, "reps" DESC NULLS LAST
      ) AS "heaviest"
    ) AS "ordered"
    WHERE "place" <= 50;

    UPDATE "workouts" SET "deleted_at" = now(), "updated_at" = now() WHERE "id" = draft."id";
  END LOOP;
END $$;
--> statement-breakpoint
-- Completed sessions join the training with their name. `updated_at` stays: the session itself
-- did not change, so the training sync must not read it again.
UPDATE "workouts" SET "training_id" = "trainings"."id"
FROM "trainings"
WHERE "workouts"."training_id" IS NULL
  AND "workouts"."status" = 'completed'
  AND "workouts"."deleted_at" IS NULL
  AND "trainings"."deleted_at" IS NULL
  AND "trainings"."user_id" = "workouts"."user_id"
  AND lower(btrim("trainings"."name")) = lower(btrim("workouts"."title"));

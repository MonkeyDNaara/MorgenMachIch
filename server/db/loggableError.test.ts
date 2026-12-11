import { DrizzleQueryError } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { loggableError, maskQuoted } from "@/server/db/loggableError";

/** Shaped like postgres.js's PostgresError: its fields are assigned onto the error. */
function postgresError(fields: Record<string, string>): Error {
  const error = new Error(fields.message);
  error.name = "PostgresError";
  return Object.assign(error, fields);
}

const NOTES = "Knee hurt on the lunges";

describe("loggableError (#531)", () => {
  it("drops the params of a failed query but keeps the SQL with placeholders", () => {
    const error = new DrizzleQueryError(
      'insert into "workouts" ("notes") values ($1)',
      [NOTES],
      postgresError({
        message: "value too long for type character varying(2000)",
        code: "22001",
        routine: "varchar",
      }),
    );
    const logged = loggableError(error);

    expect(JSON.stringify(logged)).not.toContain(NOTES);
    expect(logged).toEqual({
      name: "DrizzleQueryError",
      query: 'insert into "workouts" ("notes") values ($1)',
      message: "Failed query",
      cause: {
        name: "PostgresError",
        message: "value too long for type character varying(2000)",
        code: "22001",
        routine: "varchar",
      },
    });
  });

  it("never keeps the detail of a Postgres error and masks values in its message", () => {
    const error = new DrizzleQueryError(
      "insert into exercises values ($1)",
      ["Leg day"],
      postgresError({
        message: 'duplicate key value violates unique constraint "exercises_user_name"',
        detail: "Key (user_id, name)=(u1, Leg day) already exists.",
        code: "23505",
        table_name: "exercises",
        constraint_name: "exercises_user_name",
      }),
    );
    const logged = loggableError(error);

    expect(JSON.stringify(logged)).not.toContain("Leg day");
    expect(logged).toMatchObject({
      cause: {
        message: 'duplicate key value violates unique constraint "…"',
        code: "23505",
        table: "exercises",
        constraint: "exercises_user_name",
      },
    });
  });

  it("cleans a Postgres error that was not wrapped by Drizzle", () => {
    const logged = loggableError(
      postgresError({ message: 'invalid input syntax for type uuid: "not-an-id"', code: "22P02" }),
    );
    expect(logged).toEqual({
      name: "PostgresError",
      message: 'invalid input syntax for type uuid: "…"',
      code: "22P02",
    });
  });

  it("keeps a query error without a cause", () => {
    expect(loggableError(new DrizzleQueryError("select 1", []))).toEqual({
      name: "DrizzleQueryError",
      query: "select 1",
      message: "Failed query",
    });
  });

  it("returns any other error unchanged", () => {
    const error = new Error("n8n unreachable");
    expect(loggableError(error)).toBe(error);
    expect(loggableError("text")).toBe("text");
  });
});

describe("maskQuoted", () => {
  it("masks every double-quoted part", () => {
    expect(maskQuoted('relation "api_keys" does not exist')).toBe('relation "…" does not exist');
    expect(maskQuoted('value "3000000000" is out of range for type integer')).toBe(
      'value "…" is out of range for type integer',
    );
  });
});

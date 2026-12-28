import { describe, expect, it } from "vitest";
import { z } from "zod";
import { loggableIssues } from "@/server/db/loggableIssues";

const issuesOf = (schema: z.ZodType, value: unknown) =>
  loggableIssues(schema.safeParse(value).error!);

describe("loggableIssues (#603)", () => {
  it("keeps the path and code of every issue", () => {
    const schema = z.object({
      title: z.string().min(1),
      sets: z.array(z.object({ reps: z.int() })),
    });
    expect(issuesOf(schema, { title: "", sets: [{ reps: 5 }, { reps: "five" }] })).toEqual([
      { path: "title", code: "too_small" },
      { path: "sets.1.reps", code: "invalid_type" },
    ]);
  });

  it("drops the message, which can contain a value", () => {
    const schema = z.string().superRefine((notes, ctx) => {
      ctx.addIssue({ code: "custom", message: `Bad: ${notes}` });
    });
    expect(issuesOf(schema, "Knee hurt")).toEqual([{ path: "", code: "custom" }]);
  });

  it("drops the names of unknown keys", () => {
    expect(issuesOf(z.strictObject({}), { "Knee hurt": 1 })).toEqual([
      { path: "", code: "unrecognized_keys" },
    ]);
  });
});

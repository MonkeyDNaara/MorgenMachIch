import { z } from "zod";
import { ManagerRunIdSchema, ManagerRunSchema } from "@/lib/types/manager";
import { noContent, ok } from "@/server/api/json";
import { managerRunNotFound } from "@/server/manager/client";
import { managerRoute } from "@/server/manager/route";

type Params = { id: string };

function runId({ id }: Params): string {
  const result = ManagerRunIdSchema.safeParse(id);
  if (!result.success) throw managerRunNotFound();
  return result.data;
}

/** `GET /api/manager/runs/{id}` (#631): running, answered or failed. */
export const GET = managerRoute<Params>(async ({ call, params }) =>
  ok(await call({ action: "run", id: runId(params) }, ManagerRunSchema)),
);

/** `DELETE /api/manager/runs/{id}` (#631): stops the run; one that has ended stays as it is. */
export const DELETE = managerRoute<Params>(async ({ call, params }) => {
  await call({ action: "cancel", id: runId(params) }, z.null());
  return noContent();
});

import { ManagerStatusSchema } from "@/lib/types/manager";
import { ok } from "@/server/api/json";
import { managerRoute } from "@/server/manager/route";

/** `GET /api/manager/status` (#631): the newest scheduled run of every kind, without texts. */
export const GET = managerRoute(async ({ call }) =>
  ok(await call({ action: "status" }, ManagerStatusSchema)),
);

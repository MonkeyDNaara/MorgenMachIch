import { z } from "zod";
import { accepted } from "@/server/api/json";
import { managerRoute } from "@/server/manager/route";

/**
 * `POST /api/manager/suggestions` (#631): "Suggest again". Starts the daily run now and answers
 * `202`; the new lists arrive through the dashboard API. `409` while such a run is going on.
 */
export const POST = managerRoute(async ({ call }) => {
  await call({ action: "suggest" }, z.null());
  return accepted(null);
});

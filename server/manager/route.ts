import "server-only";
import type { z } from "zod";
import { handle } from "@/server/api/handle";
import { getOwnerId } from "@/server/auth/isOwner";
import { notOwner, requireOwner } from "@/server/auth/owner";
import { getManagerEnv } from "@/server/env";
import { callManager, type ManagerAction } from "@/server/manager/client";

type ManagerRouteArgs<P> = {
  request: Request;
  params: P;
  call: <T>(action: ManagerAction, schema: z.ZodType<T>) => Promise<T>;
};

/**
 * One `/api/manager/*` Route Handler (#631): `handle()` (CSRF checks, session, error contract) →
 * owner check (the unknown-endpoint 404 for everyone else and while the feature is off) → the route.
 * Session only: no API key may talk to the Manager. It uses none of the user's parallel slots
 * (#609), because it waits for the Mac and not for the database.
 */
export function managerRoute<P = Record<string, never>>(
  fn: (args: ManagerRouteArgs<P>) => Promise<Response>,
) {
  return handle<P>(
    { access: "session", parallelLimit: false },
    async ({ api, request, params }) => {
      requireOwner(getOwnerId(), api.ctx.userId);
      const env = getManagerEnv() ?? notOwner();
      return fn({ request, params, call: (action, schema) => callManager(env, action, schema) });
    },
  );
}

import { NextResponse, type NextRequest } from "next/server";
import packageJson from "@/package.json";
import { getDb } from "@/server/db/client";
import {
  buildHealthBody,
  createDatabaseCheck,
  healthHttpStatus,
  shortCommit,
} from "@/server/health";

/** One for all requests: they share a running check and its result (#609). */
const checkDatabase = createDatabaseCheck(getDb);

/**
 * `GET /api/health` (#305): liveness for Render's health check — no database.
 * `GET /api/health?db=1`: deep check with `select 1` against Neon and a look for
 * missing migrations (#607), 200 / 503; the result can be up to 10 seconds old (#609).
 * Route Handlers aren't cached, and reading the request keeps this dynamic.
 */
export async function GET(request: NextRequest) {
  const deep = request.nextUrl.searchParams.get("db") === "1";
  const body = buildHealthBody({
    version: packageJson.version,
    commit: shortCommit(process.env.RENDER_GIT_COMMIT),
    db: deep ? await checkDatabase() : undefined,
  });
  return NextResponse.json(body, {
    status: healthHttpStatus(body),
    headers: { "Cache-Control": "no-store" },
  });
}

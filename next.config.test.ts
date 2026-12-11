import { describe, expect, it } from "vitest";
import nextConfig, { SECURITY_HEADERS } from "./next.config";

async function headersFor(source: string) {
  const rules = (await nextConfig.headers?.()) ?? [];
  return rules.find((rule) => rule.source === source)?.headers ?? [];
}

describe("next.config security headers (#529)", () => {
  it("sends the security headers on every path", async () => {
    expect(await headersFor("/:path*")).toEqual(SECURITY_HEADERS);
  });

  it("forbids framing by any site", () => {
    const value = (key: string) => SECURITY_HEADERS.find((h) => h.key === key)?.value;
    expect(value("Content-Security-Policy")).toBe("frame-ancestors 'none'");
    expect(value("X-Frame-Options")).toBe("DENY");
    expect(value("X-Content-Type-Options")).toBe("nosniff");
    expect(value("Referrer-Policy")).toBe("strict-origin-when-cross-origin");
    expect(value("Strict-Transport-Security")).toMatch(/^max-age=\d+$/);
  });

  it("keeps the service worker uncached", async () => {
    expect(await headersFor("/sw.js")).toContainEqual({ key: "Cache-Control", value: "no-cache" });
  });

  it("does not name the framework", () => {
    expect(nextConfig.poweredByHeader).toBe(false);
  });

  it("leaves the wake lock of the training timer allowed", () => {
    expect(SECURITY_HEADERS.map((h) => h.key)).not.toContain("Permissions-Policy");
  });
});

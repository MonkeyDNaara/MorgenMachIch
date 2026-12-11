import type { NextConfig } from "next";

/**
 * Security headers for every response (#529, finding F1 of #515). They can't break the app:
 * no script CSP (Next's inline scripts would need nonces), only `frame-ancestors`, so no
 * other site can show a page in a frame (clickjacking of e.g. "Revoke key").
 * HSTS: one year, no `includeSubDomains` / `preload` (only the apex domain is in use).
 * No `Permissions-Policy`: the training timer needs the Screen Wake Lock API.
 */
export const SECURITY_HEADERS = [
  { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000" },
];

const nextConfig: NextConfig = {
  // No image optimizer (#495): the screenshots are pre-optimized WebP and every
  // <Image> is unoptimized, so /_next/image would only be unused attack surface.
  images: { unoptimized: true },
  // Don't name the framework in every response (#529).
  poweredByHeader: false,
  async headers() {
    return [
      { source: "/:path*", headers: SECURITY_HEADERS },
      // The service worker (#81) must never come from the HTTP cache, or a new
      // deploy would only be noticed after the browser's cache expires.
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;

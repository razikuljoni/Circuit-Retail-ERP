import type { NextConfig } from "next";

const isProd = process.env.NODE_ENV === "production";

/**
 * Baseline security headers — applied in every environment.
 * Kept conservative so local tooling and embedded previews keep working.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "X-DNS-Prefetch-Control", value: "on" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
  // Browsers only honor HSTS over HTTPS, so it is safe to always send.
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains; preload",
  },
];

/**
 * Production-only hardening.
 *
 * CSP notes:
 *  - `unsafe-eval` is REMOVED from script-src — the production build does not
 *    eval code, so it is unnecessary attack surface.
 *  - `unsafe-inline` stays in script-src because the Next.js App Router emits
 *    inline bootstrap / RSC payload <script> tags during hydration. Removing it
 *    breaks the app unless a per-request nonce is wired through the server —
 *    tracked as a follow-up. (style-src also needs it for Tailwind's inline
 *    critical CSS.)
 *  - images accept data:/blob: (the product image pipeline compresses to data
 *    URIs) plus https:/http: because shop owners can paste external image URLs.
 */
const prodHeaders = [
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  {
    key: "Content-Security-Policy",
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob: https: http:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "object-src 'none'",
      "base-uri 'self'",
      "form-action 'self'",
      "frame-ancestors 'self'",
    ].join("; "),
  },
];

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  reactStrictMode: false,
  headers: async () => [
    {
      source: "/:path*",
      headers: isProd ? [...securityHeaders, ...prodHeaders] : securityHeaders,
    },
    // The app shell is time-sensitive (live Dhaka clock, "today" math). Never
    // let the edge cache serve a stale HTML document — first load must show
    // today, not a cached snapshot from days ago.
    {
      source: "/",
      headers: [{ key: "Cache-Control", value: "no-store, max-age=0" }],
    },
  ],
};

export default nextConfig;

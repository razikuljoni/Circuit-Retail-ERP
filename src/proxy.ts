// API write protection + rate limiting.
//
// Deployment model:
//   · LAN / Docker (single-shop): writes are open (unauthenticated by design).
//   · Public demo (DEMO_MODE=1): every mutating /api call needs the
//     x-admin-token header, fail-closed. Reads stay open.
//
// /api/seed and /api/backup self-gate with their own tokens, so they are
// excluded here to avoid double-gating.
//
// Rate limiting is a best-effort in-memory fixed window (per isolate). It
// blunts brute-force / runaway clients on a single instance; it is not a
// distributed quota.
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SELF_GATED = new Set(["/api/seed", "/api/backup"]);

// Fixed-window rate limit for mutating requests, keyed by client IP.
const RATE_LIMIT = 60;
const WINDOW_MS = 60_000;
const hits = new Map<string, { count: number; start: number }>();

function rateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = hits.get(ip);
  if (!entry || now - entry.start > WINDOW_MS) {
    hits.set(ip, { count: 1, start: now });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_LIMIT;
}

/** Constant-time string compare (length-safe) for the Edge runtime. */
function tokenMatches(provided: string, expected: string): boolean {
  if (provided.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < provided.length; i++) {
    diff |= provided.charCodeAt(i) ^ expected.charCodeAt(i);
  }
  return diff === 0;
}

export function proxy(req: NextRequest) {
  if (!MUTATING.has(req.method)) return NextResponse.next();

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (rateLimited(ip)) {
    return NextResponse.json({ error: "Too many requests — slow down." }, { status: 429 });
  }

  // LAN / non-demo deployments stay open.
  if (process.env.DEMO_MODE !== "1") return NextResponse.next();

  // Routes that enforce their own token are left alone.
  if (SELF_GATED.has(req.nextUrl.pathname)) return NextResponse.next();

  const expected = process.env.ADMIN_TOKEN;
  if (!expected) {
    // Fail closed: demo mode with no configured token rejects all writes.
    return NextResponse.json(
      { error: "Writes are disabled on this demo. Set ADMIN_TOKEN to enable them." },
      { status: 403 }
    );
  }
  const provided = req.headers.get("x-admin-token") ?? "";
  if (!tokenMatches(provided, expected)) {
    return NextResponse.json(
      { error: "Unauthorized. Send the ADMIN_TOKEN value as the x-admin-token header." },
      { status: 403 }
    );
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/api/:path*"],
};

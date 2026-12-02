// API protection: rate limiting, demo write-gating, and role-based access.
//
// Deployment model:
//   · LAN / Docker (single-shop): writes are open (unauthenticated by design).
//   · Public demo (DEMO_MODE=1): every mutating /api call needs the
//     x-admin-token header, fail-closed. Reads stay open.
//   · Roles (OWNER_PIN/CASHIER_PIN or ROLE_ENFORCE=1): requests carry a signed
//     x-role-token. owner → everything; cashier → POS + Sales only. When a valid
//     role token is present it governs (satisfies authorization); otherwise the
//     demo admin-token gate applies.
//
// /api/seed and /api/backup self-gate with their own tokens, so they are
// excluded from the admin-token gate here to avoid double-gating.
//
// Rate limiting is a best-effort in-memory fixed window (per isolate).
import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { verifyRoleToken, ROLE_HEADER, type Role } from "@/lib/role";

const MUTATING = new Set(["POST", "PUT", "PATCH", "DELETE"]);
const SELF_GATED = new Set(["/api/seed", "/api/backup"]);
const LOGIN_PATH = "/api/auth/login";

// Cashier visibility: POS + Sales. Reads for the POS/dashboard context are
// allowed; writes only where the POS actually mutates (sales + shifts).
const CASHIER_READ = [
  "/api/sales",
  "/api/shifts",
  "/api/products",
  "/api/dashboard",
  "/api/notifications",
  "/api/reports",
];
const CASHIER_WRITE = ["/api/sales", "/api/shifts"];

function pathAllowed(paths: string[], path: string): boolean {
  return paths.some((p) => path === p || path.startsWith(`${p}/`));
}

function cashierAllowed(path: string, method: string): boolean {
  if (method === "GET" || method === "HEAD") return pathAllowed(CASHIER_READ, path);
  return pathAllowed(CASHIER_WRITE, path);
}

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

function rolesConfigured(): boolean {
  return (
    process.env.ROLE_ENFORCE === "1" ||
    !!process.env.OWNER_PIN ||
    !!process.env.CASHIER_PIN
  );
}

export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  const method = req.method;

  if (MUTATING.has(method)) {
    const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
    if (rateLimited(ip)) {
      return NextResponse.json({ error: "Too many requests — slow down." }, { status: 429 });
    }
  }

  // ── Role-based access (when configured) ────────────────────────────────────
  if (rolesConfigured() && path !== LOGIN_PATH && path.startsWith("/api/")) {
    const token = req.headers.get(ROLE_HEADER);
    const role: Role | null = await verifyRoleToken(token);
    if (!role) {
      return NextResponse.json({ error: "Login required (missing or invalid role token)." }, { status: 401 });
    }
    if (role === "cashier" && !cashierAllowed(path, method)) {
      return NextResponse.json(
        { error: "Cashier role is limited to POS and Sales." },
        { status: 403 }
      );
    }
    // Valid role token governs — owner (or allowed cashier path) passes.
    return NextResponse.next();
  }

  // ── Demo write-gating (no role token → fall back to admin token) ──────────
  if (!MUTATING.has(method)) return NextResponse.next();
  if (process.env.DEMO_MODE !== "1") return NextResponse.next();
  if (SELF_GATED.has(path)) return NextResponse.next();

  const expected = process.env.ADMIN_TOKEN;
  if (!expected) {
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

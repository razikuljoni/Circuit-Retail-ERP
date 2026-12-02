// Shared token-gate for protected routes (seed, backup, and all mutating APIs).
// Fail-closed: in production a missing/unset token rejects every request.
// In development the gate is open for convenience.
import { timingSafeEqual } from "node:crypto";

/** True when the request carries the expected token for `headerName`. */
export function tokenAuthorized(req: Request, headerName: string): boolean {
  if (process.env.NODE_ENV !== "production") return true;
  const expected = process.env.ADMIN_TOKEN ?? process.env.SEED_TOKEN;
  if (!expected) return false;
  const provided = req.headers.get(headerName) ?? "";
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Standard 403 body for a rejected token-gated request. */
export function forbidden(message: string): Response {
  return Response.json({ error: message }, { status: 403 });
}

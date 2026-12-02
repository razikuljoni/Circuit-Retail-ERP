// Role tokens — signed, stateless, and verifiable in BOTH the Node route
// runtime and the Edge proxy (uses Web Crypto `crypto.subtle`, available in
// Node 18+ and Edge). A token encodes a role + expiry so the Edge middleware
// can authorize a request without a DB round-trip.
//
// Roles:
//   owner   — full access
//   cashier — POS + Sales only (see CASHIER_PATHS in proxy.ts)

export type Role = "owner" | "cashier";

const ROLE_HEADER = "x-role-token";

function secret(): string | null {
  return process.env.ROLE_SECRET || process.env.ADMIN_TOKEN || null;
}

async function key(): Promise<CryptoKey | null> {
  const s = secret();
  if (!s) return null;
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(s),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

function b64url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function b64urlDecode(s: string): Uint8Array {
  const pad = s.replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(pad + "=".repeat((4 - (pad.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Sign a role token valid for `ttlMs` (default 12h). */
export async function signRoleToken(role: Role, ttlMs = 12 * 3600_000): Promise<string | null> {
  const k = await key();
  if (!k) return null;
  const payload = `${role}.${Date.now() + ttlMs}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(payload))
  );
  return `${b64url(sig)}.${b64url(new TextEncoder().encode(payload))}`;
}

/** Verify a token; returns the role or null when invalid/expired. */
export async function verifyRoleToken(token: string | null | undefined): Promise<Role | null> {
  if (!token) return null;
  const k = await key();
  if (!k) return null;
  const dot = token.indexOf(".");
  if (dot <= 0) return null;
  const sigB64 = token.slice(0, dot);
  const payloadB64 = token.slice(dot + 1);
  let payload: string;
  try {
    payload = new TextDecoder().decode(b64urlDecode(payloadB64));
  } catch {
    return null;
  }
  const expected = new Uint8Array(
    await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(payload))
  );
  const given = b64urlDecode(sigB64);
  if (expected.length !== given.length) return null;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) diff |= expected[i] ^ given[i];
  if (diff !== 0) return null;
  const [role, expStr] = payload.split(".");
  if (role !== "owner" && role !== "cashier") return null;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || Date.now() > exp) return null;
  return role;
}

/** Validate a plaintext PIN against the configured owner/cashier PINs. */
export function roleForPin(pin: string): Role | null {
  const ownerPin = process.env.OWNER_PIN;
  const cashierPin = process.env.CASHIER_PIN;
  if (ownerPin && timingSafeEqualStr(pin, ownerPin)) return "owner";
  if (cashierPin && timingSafeEqualStr(pin, cashierPin)) return "cashier";
  return null;
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export { ROLE_HEADER };

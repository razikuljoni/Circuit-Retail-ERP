// Client-side role session (localStorage). The token is a signed HMAC issued by
// POST /api/auth/login and attached to every API request as x-role-token.
// The server (proxy.ts) is the authority — this is only a convenience cache.
import type { Role } from './role'

const KEY = 'circuit.role'

export type RoleSession = { role: Role; token: string }

export function getSession(): RoleSession | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(KEY)
    if (!raw) return null
    const p = JSON.parse(raw) as RoleSession
    if (!p || typeof p.token !== 'string' || (p.role !== 'owner' && p.role !== 'cashier')) return null
    return p
  } catch {
    return null
  }
}

export function setSession(s: RoleSession): void {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(s))
  } catch {
    /* ignore quota/privacy errors */
  }
}

export function clearSession(): void {
  try {
    window.localStorage.removeItem(KEY)
  } catch {
    /* ignore */
  }
}

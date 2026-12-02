// POST /api/auth/login — exchange a PIN for a signed role token.
// Body: { pin }. Returns { role, token }. In development the gate is open
// (returns a cashier token when no PINs are configured) for local convenience.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { bad, zodMsg } from '@/lib/api-utils'
import { roleForPin, signRoleToken } from '@/lib/role'

export const dynamic = 'force-dynamic'

const postSchema = z.object({ pin: z.string().min(1).max(64) })

export async function POST(req: NextRequest) {
  try {
    const { pin } = postSchema.parse(await req.json())

    if (process.env.NODE_ENV !== 'production') {
      // Dev: open. Prefer an explicit role if PINs are configured, else cashier.
      const role = roleForPin(pin) ?? 'cashier'
      const token = await signRoleToken(role)
      return NextResponse.json({ role, token, dev: true })
    }

    const role = roleForPin(pin)
    if (!role) return bad('Invalid PIN', 401)
    const token = await signRoleToken(role)
    if (!token) return bad('Server signing is not configured (set ROLE_SECRET)', 500)
    return NextResponse.json({ role, token })
  } catch (e) {
    if (e instanceof z.ZodError) return bad(zodMsg(e))
    console.error('POST /api/auth/login error:', e)
    return bad('Login failed', 500)
  }
}

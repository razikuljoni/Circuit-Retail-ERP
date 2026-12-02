// POST /api/customers/[id]/collect — record a partial payment against a
// customer's outstanding credit (the "missing half" of the credit-limit rule).
// Applies the amount to outstanding COMPLETED sales oldest-first until it is
// exhausted. Returns { collected, appliedTo, remainingDue }.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { bad, zodMsg, round2 } from '@/lib/api-utils'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

const postSchema = z.object({
  amount: z.number().positive('Amount must be > 0').max(99_999_999),
})

export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  try {
    const { amount } = postSchema.parse(await req.json())

    const result = await db.$transaction(async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id }, select: { name: true } })
      if (!customer) throw Object.assign(new Error('Customer not found'), { status: 404 })

      const sales = await tx.sale.findMany({
        where: { customerId: id, status: 'COMPLETED' },
        orderBy: { createdAt: 'asc' }, // oldest debt first
        select: { id: true, total: true, paid: true },
      })

      let remaining = round2(amount)
      let appliedTo = 0

      for (const s of sales) {
        if (remaining <= 0.001) break
        const due = round2(s.total - s.paid)
        if (due <= 0.001) continue
        const pay = round2(Math.min(due, remaining))
        await tx.sale.update({
          where: { id: s.id },
          data: { paid: round2(s.paid + pay) },
        })
        remaining = round2(remaining - pay)
        appliedTo += 1
      }

      // Any amount beyond total dues is not collected (cannot overpay a sale).
      const collected = round2(amount - remaining)

      // Recompute remaining due across all outstanding sales.
      const after = await tx.sale.findMany({
        where: { customerId: id, status: 'COMPLETED' },
        select: { total: true, paid: true },
      })
      const remainingDue = round2(
        after.reduce((sum, s) => sum + Math.max(0, s.total - s.paid), 0)
      )

      return { collected, appliedTo, remainingDue }
    })

    if (result.collected <= 0) {
      return bad('Customer has no outstanding dues to collect')
    }
    return NextResponse.json({ ok: true, ...result })
  } catch (e) {
    if (e instanceof z.ZodError) return bad(zodMsg(e))
    if (e instanceof Error) {
      const status = (e as Error & { status?: number }).status
      if (status === 404) return bad('Customer not found', 404)
    }
    console.error('POST /api/customers/[id]/collect error:', e)
    return bad('Failed to collect payment', 500)
  }
}

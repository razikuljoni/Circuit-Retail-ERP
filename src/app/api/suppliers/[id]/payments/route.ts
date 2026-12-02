// POST /api/suppliers/[id]/payments — record a payment against a supplier.
// Body: { amount, paidAt?: YYYY-MM-DD, poId?: string, note?: string }
// GET  — list the supplier's payments (newest first).
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { bad, zodMsg, round2 } from '@/lib/api-utils'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

const postSchema = z.object({
  amount: z.number().positive('Amount must be > 0').max(99_999_999),
  paidAt: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'paidAt must be YYYY-MM-DD')
    .optional(),
  poId: z.string().trim().min(1).optional(),
  note: z.string().max(500).optional().nullable(),
})

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  try {
    const payments = await db.supplierPayment.findMany({
      where: { supplierId: id },
      orderBy: { paidAt: 'desc' },
      include: { po: { select: { poNo: true } } },
    })
    return NextResponse.json({ payments })
  } catch (e) {
    console.error('GET /api/suppliers/[id]/payments', e)
    return bad('Failed to load payments', 500)
  }
}

export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  try {
    const body = postSchema.parse(await req.json())

    const supplier = await db.supplier.findUnique({ where: { id }, select: { id: true } })
    if (!supplier) return bad('Supplier not found', 404)

    if (body.poId) {
      const po = await db.purchaseOrder.findUnique({ where: { id: body.poId }, select: { id: true } })
      if (!po) return bad('Purchase order not found', 404)
    }

    const payment = await db.supplierPayment.create({
      data: {
        supplierId: id,
        poId: body.poId ?? null,
        amount: round2(body.amount),
        paidAt: body.paidAt ? new Date(`${body.paidAt}T00:00:00Z`) : new Date(),
        note: body.note ?? null,
      },
      include: { po: { select: { poNo: true } } },
    })

    return NextResponse.json(payment, { status: 201 })
  } catch (e) {
    if (e instanceof z.ZodError) return bad(zodMsg(e))
    console.error('POST /api/suppliers/[id]/payments', e)
    return bad('Failed to record payment', 500)
  }
}

// POST /api/sales/[id]/refund — full or PARTIAL refund.
//
// Body (all optional):
//   items?: [{ saleItemId, qty }]  — partial: refund only these quantities.
//                                    Omit for a full refund of every line.
//   reason?: string                — why (audit trail)
//   by?: string                    — who (audit trail)
//
// Restores EXACTLY the refunded quantities to stock, writes REFUND ledger rows,
// advances SaleItem.refundedQty, marks the sale REFUNDED only once every line is
// fully refunded, and records who/when/why on the Sale.
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { db } from '@/lib/db'
import { bad, zodMsg, round2 } from '@/lib/api-utils'

export const dynamic = 'force-dynamic'

type Ctx = { params: Promise<{ id: string }> }

const bodySchema = z.object({
  items: z
    .array(z.object({ saleItemId: z.string().min(1), qty: z.number().positive() }))
    .min(1)
    .optional(),
  reason: z.string().max(500).optional(),
  by: z.string().max(120).optional(),
})

const EPS = 0.001

export async function POST(req: NextRequest, ctx: Ctx) {
  const { id } = await ctx.params
  try {
    const raw = await req.text()
    const body = raw ? bodySchema.parse(JSON.parse(raw)) : {}

    const existing = await db.sale.findUnique({ where: { id }, include: { items: true } })
    if (!existing) return bad('Sale not found', 404)
    if (existing.status === 'REFUNDED') return bad('Sale has already been refunded')

    const itemsById = new Map(existing.items.map((it) => [it.id, it]))

    // Build the refund plan: line id → qty to refund this call.
    const plan = new Map<string, number>()
    if (body.items) {
      for (const req of body.items) {
        const item = itemsById.get(req.saleItemId)
        if (!item) return bad('Sale item not found', 404)
        const remaining = round2(item.qty - item.refundedQty)
        if (req.qty > remaining + EPS) {
          return bad(
            `Cannot refund ${req.qty} of "${item.name}" — only ${remaining} remaining`
          )
        }
        plan.set(item.id, round2((plan.get(item.id) ?? 0) + req.qty))
      }
    } else {
      // Full refund: everything not yet refunded.
      for (const item of existing.items) {
        const remaining = round2(item.qty - item.refundedQty)
        if (remaining > EPS) plan.set(item.id, remaining)
      }
    }

    if (plan.size === 0) return bad('Nothing left to refund on this sale')

    const updated = await db.$transaction(async (tx) => {
      let refundAmount = 0

      for (const [saleItemId, refundQty] of plan) {
        const item = itemsById.get(saleItemId)!
        refundAmount += item.qty > 0 ? round2((item.total * refundQty) / item.qty) : 0

        if (item.productId) {
          const product = await tx.product.findUnique({ where: { id: item.productId } })
          if (product) {
            const before = product.stock
            const after = before + refundQty
            await tx.product.update({
              where: { id: product.id },
              data: { stock: after },
            })
            await tx.stockMovement.create({
              data: {
                productId: product.id,
                type: 'REFUND',
                qty: refundQty,
                before,
                after,
                reference: existing.invoiceNo,
                note: body.reason ? `Refund: ${body.reason}` : 'Refund',
              },
            })
          }
        }

        await tx.saleItem.update({
          where: { id: saleItemId },
          data: { refundedQty: round2(item.refundedQty + refundQty) },
        })
      }

      // Fully refunded once every line has refundedQty >= qty.
      const fresh = await tx.saleItem.findMany({ where: { saleId: id } })
      const fullyRefunded = fresh.every((it) => it.refundedQty >= it.qty - EPS)

      const sale = await tx.sale.update({
        where: { id },
        data: {
          status: fullyRefunded ? 'REFUNDED' : existing.status,
          refundedAt: existing.refundedAt ?? new Date(),
          refundReason: body.reason ?? existing.refundReason ?? null,
          refundedBy: body.by ?? existing.refundedBy ?? null,
        },
        include: { items: true, customer: true },
      })

      return { sale, refundAmount, fullyRefunded }
    })

    return NextResponse.json({
      ...updated.sale,
      refundAmount: round2(updated.refundAmount),
      fullyRefunded: updated.fullyRefunded,
    })
  } catch (e) {
    if (e instanceof z.ZodError) return bad(zodMsg(e))
    console.error('POST /api/sales/[id]/refund error:', e)
    return bad('Failed to refund sale', 500)
  }
}

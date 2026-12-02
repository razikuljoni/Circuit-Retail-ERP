// GET  /api/sales — filtered sales list with summary (whole filtered set)
// POST /api/sales — THE CORE POS ENDPOINT (transactional: sale + items + stock movements)
import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { Prisma } from '@prisma/client'
import { db } from '@/lib/db'
import { bad, zodMsg, round2, isDayKey, numParam, nextDocNumber, isUniqueError } from '@/lib/api-utils'
import { dayKeyToUTCStart, dayKeyToUTCEnd, dhakaDateKey } from '@/lib/format'
import { computeSaleTotals, computeChange } from '@/lib/money'

export const dynamic = 'force-dynamic'

const saleItemSchema = z.object({
  productId: z.string().trim().min(1, 'productId is required'),
  qty: z.number().positive('Qty must be > 0'),
  unitPrice: z.number().min(0, 'unitPrice must be >= 0'),
  discount: z.number().min(0, 'discount must be >= 0').optional().default(0),
})

const postSchema = z.object({
  items: z.array(saleItemSchema).min(1, 'At least one item is required'),
  customerId: z.string().trim().optional().nullable(),
  paymentMethod: z.enum(['CASH', 'CARD', 'MOBILE']),
  orderDiscount: z.number().min(0).optional().default(0),
  paid: z.number().min(0).optional(),
  note: z.string().max(1000).optional().nullable(),
})

/** Outstanding credit for a sale (total − paid, when positive). */
function dueOf(s: { total: number; paid: number }): number {
  return Math.max(0, round2(s.total - s.paid))
}

export async function GET(req: NextRequest) {
  try {
    const sp = req.nextUrl.searchParams
    const from = sp.get('from')
    const to = sp.get('to')
    const method = sp.get('method')
    const status = sp.get('status')
    const search = sp.get('search')?.trim() ?? ''
    const shiftId = sp.get('shiftId')?.trim() ?? ''
    const limit = Math.min(500, Math.max(1, Math.floor(numParam(sp.get('limit'), 50))))
    const offset = Math.max(0, Math.floor(numParam(sp.get('offset'), 0)))

    const where: Prisma.SaleWhereInput = {}

    // Shift filter: a sale belongs to a shift by its creation window
    // [openedAt, closedAt) — sales carry no shiftId FK.
    if (shiftId) {
      const shift = await db.shift.findUnique({
        where: { id: shiftId },
        select: { openedAt: true, closedAt: true },
      })
      if (!shift) return bad('Shift not found', 404)
      where.createdAt = { gte: shift.openedAt, lt: shift.closedAt ?? new Date() }
    }
    if (isDayKey(from) || isDayKey(to)) {
      const createdAt: Prisma.DateTimeFilter = {}
      if (isDayKey(from)) createdAt.gte = dayKeyToUTCStart(from)
      if (isDayKey(to)) createdAt.lt = dayKeyToUTCEnd(to)
      where.createdAt = createdAt
    }
    if (method && ['CASH', 'CARD', 'MOBILE'].includes(method)) where.paymentMethod = method
    if (status && ['COMPLETED', 'REFUNDED'].includes(status)) where.status = status
    if (search) {
      where.OR = [
        { invoiceNo: { contains: search } },
        { customer: { is: { name: { contains: search } } } },
      ]
    }

    const completedWhere: Prisma.SaleWhereInput = { ...where, status: 'COMPLETED' }
    const refundedWhere: Prisma.SaleWhereInput = { ...where, status: 'REFUNDED' }

    const [sales, totalCount, completedAgg, refundedAgg] = await Promise.all([
      db.sale.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
        include: { items: true, customer: true },
      }),
      db.sale.count({ where }),
      db.sale.aggregate({
        where: completedWhere,
        _count: true,
        _sum: { total: true, discount: true, tax: true, profit: true },
      }),
      db.sale.aggregate({
        where: refundedWhere,
        _count: true,
        _sum: { total: true },
      }),
    ])

    return NextResponse.json({
      sales: sales.map((s) => ({ ...s, due: dueOf(s) })),
      total: totalCount,
      summary: {
        count: completedAgg._count + refundedAgg._count,
        gross: round2(completedAgg._sum.total ?? 0),
        discounts: round2(completedAgg._sum.discount ?? 0),
        refunds: round2(refundedAgg._sum.total ?? 0),
        tax: round2(completedAgg._sum.tax ?? 0),
        profit: round2(completedAgg._sum.profit ?? 0),
      },
    })
  } catch (e) {
    console.error('GET /api/sales error:', e)
    return bad('Failed to load sales', 500)
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = postSchema.parse(await req.json())

    // Merge duplicate product lines so stock math is cumulative per product.
    const qtyByProduct = new Map<string, number>()
    for (const item of body.items) {
      qtyByProduct.set(item.productId, (qtyByProduct.get(item.productId) ?? 0) + item.qty)
    }
    const productIds = [...qtyByProduct.keys()]

    // Fast-fail validation outside the transaction.
    const products = await db.product.findMany({ where: { id: { in: productIds } } })
    const productMap = new Map(products.map((p) => [p.id, p]))
    for (const pid of productIds) {
      const product = productMap.get(pid)
      if (!product) return bad('Product not found for one of the cart items')
      if (!product.isActive) return bad(`Product "${product.name}" is inactive`)
    }

    // Re-price every line from the DB. The client never dictates price — any
    // unitPrice in the body is ignored. Reject discounts that exceed the line
    // total so line totals and tax can never go negative.
    let roughSubtotal = 0
    for (const item of body.items) {
      const product = productMap.get(item.productId)!
      const lineGross = product.price * item.qty
      if ((item.discount ?? 0) > lineGross + 0.001) {
        return bad(`Discount for ${product.name} exceeds its line total`)
      }
      roughSubtotal += lineGross - (item.discount ?? 0)
    }
    if ((body.orderDiscount ?? 0) > roughSubtotal + 0.001) {
      return bad('Order discount exceeds the order subtotal')
    }
    const roughTotal = Math.max(0, round2(roughSubtotal - (body.orderDiscount ?? 0)))
    if (body.paid !== undefined && round2(body.paid) < roughTotal - 0.001 && !body.customerId) {
      return bad('Credit sales (partial payment) require a customer — select one at the top of the cart')
    }

    // The invoice number is allocated inside the transaction and can collide
    // under concurrency (unique constraint). Retry the WHOLE transaction on a
    // unique-constraint error — a failed create aborts the tx, so retrying just
    // the create is unsafe.
    let sale: { id: string } | null = null
    let lastErr: unknown = null
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        sale = await db.$transaction(async (tx) => {
          // Re-read products fresh so prices/stock are current at commit time.
          const freshProducts = await tx.product.findMany({ where: { id: { in: productIds } } })
          const freshMap = new Map(freshProducts.map((p) => [p.id, p]))

          // Server-priced lines → pure, unit-tested totals math (money.ts).
          const pricedLines = body.items.map((item) => {
            const product = freshMap.get(item.productId)!
            return {
              qty: item.qty,
              unitPrice: product.price, // server-authoritative
              discount: item.discount ?? 0,
              taxRate: product.taxRate ?? 0,
              costPrice: product.costPrice,
            }
          })
          const totals = computeSaleTotals(pricedLines, body.orderDiscount ?? 0)

          const itemRows = body.items.map((item, i) => {
            const product = freshMap.get(item.productId)!
            const line = totals.lines[i]
            return {
              productId: product.id,
              name: product.name,
              sku: product.sku,
              qty: item.qty,
              unitPrice: product.price,
              discount: line.discount,
              taxRate: product.taxRate ?? 0,
              tax: line.tax,
              total: line.total,
              costPrice: product.costPrice,
              imageUrl: product.imageUrl,
            }
          })

          const { subtotal, discount, tax: taxSum, costTotal, total, profit } = totals
          const paid = body.paid ?? total
          const change = computeChange(paid, total)

          if (round2(paid) < total - 0.001 && !body.customerId) {
            throw new Error('Credit sales (partial payment) require a customer — select one at the top of the cart')
          }

          const newDue = Math.max(0, round2(total - paid))
          if (newDue > 0 && body.customerId) {
            const customer = await tx.customer.findUnique({
              where: { id: body.customerId },
              select: { name: true, creditLimit: true },
            })
            if (!customer) throw new Error('Selected customer no longer exists — refresh and try again')
            if (customer.creditLimit !== null && customer.creditLimit !== undefined) {
              const outstandingRows = await tx.sale.findMany({
                where: { customerId: body.customerId, status: 'COMPLETED' },
                select: { total: true, paid: true },
              })
              const outstanding = round2(
                outstandingRows.reduce((sum, s) => sum + Math.max(0, s.total - s.paid), 0)
              )
              const limit = round2(customer.creditLimit)
              if (round2(outstanding + newDue) > limit + 0.001) {
                const remaining = Math.max(0, round2(limit - outstanding))
                throw new Error(
                  `Credit limit exceeded for ${customer.name} — limit ${limit.toFixed(2)}, ` +
                    `already due ${outstanding.toFixed(2)}, only ${remaining.toFixed(2)} available. ` +
                    `Collect the balance or raise the limit in Customers.`
                )
              }
            }
          }

          // Invoice number: INV-YYYYMMDD-#### (max+1 per Dhaka day).
          const now = new Date()
          const prefix = `INV-${dhakaDateKey(now).replace(/-/g, '')}-`
          const existingInvoices = await tx.sale.findMany({
            where: { invoiceNo: { startsWith: prefix } },
            select: { invoiceNo: true },
          })
          const invoiceNo = nextDocNumber(prefix, existingInvoices.map((r) => r.invoiceNo))

          const created = await tx.sale.create({
            data: {
              invoiceNo,
              customerId: body.customerId || null,
              subtotal: round2(subtotal),
              discount: round2(discount),
              tax: round2(taxSum),
              total,
              paid: round2(paid),
              change,
              costTotal: round2(costTotal),
              profit,
              paymentMethod: body.paymentMethod,
              status: 'COMPLETED',
              note: body.note ?? null,
              items: { create: itemRows },
            },
          })

          // Stock: conditional decrement (race-safe) + one ledger row per product.
          const stockNeeded = new Map<string, number>()
          for (const row of itemRows) {
            stockNeeded.set(row.productId, (stockNeeded.get(row.productId) ?? 0) + row.qty)
          }
          for (const [pid, need] of stockNeeded) {
            const product = freshMap.get(pid)!
            const before = product.stock
            const updated = await tx.product.updateMany({
              where: { id: pid, stock: { gte: need } },
              data: { stock: { decrement: need } },
            })
            if (updated.count === 0) {
              throw new Error(`INSUFFICIENT_STOCK:${product.name}:${before}`)
            }
            const after = before - need
            await tx.stockMovement.create({
              data: {
                productId: pid,
                type: 'SALE',
                qty: -need,
                before,
                after,
                reference: invoiceNo,
              },
            })
          }

          return { id: created.id }
        }, { timeout: 15000 })
        break
      } catch (e) {
        if (isUniqueError(e)) {
          lastErr = e
          continue
        }
        throw e
      }
    }
    if (!sale) {
      console.error('POST /api/sales: invoice allocation failed after retries:', lastErr)
      return bad('Could not allocate an invoice number — please retry')
    }

    const full = await db.sale.findUnique({
      where: { id: sale.id },
      include: { items: true, customer: true },
    })
    return NextResponse.json(full ? { ...full, due: dueOf(full) } : full, { status: 201 })
  } catch (e) {
    if (e instanceof z.ZodError) return bad(zodMsg(e))
    if (
      e instanceof Error &&
      (e.message.startsWith('Credit sales') ||
        e.message.startsWith('Credit limit exceeded') ||
        e.message.startsWith('Selected customer'))
    ) {
      return bad(e.message)
    }
    if (e instanceof Error && e.message.startsWith('INSUFFICIENT_STOCK:')) {
      const [, name, before] = e.message.split(':')
      return bad(`Insufficient stock for ${name} (available ${before})`)
    }
    console.error('POST /api/sales error:', e)
    return bad('Failed to create sale', 500)
  }
}

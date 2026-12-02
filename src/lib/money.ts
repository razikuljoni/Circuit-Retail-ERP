// Pure money math for the sale pipeline — no I/O and no `next/server`, so it
// is directly unit-testable (Vitest). The checkout route calls these helpers so
// the tested code is the code that actually runs.
//
// All money is BDT and rounds to 2 decimals via round2 at every boundary.

/** Round to 2 decimals (money). Mirrors the helper in api-utils. */
export function round2(n: number): number {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100
}

export type PricedLine = {
  qty: number
  unitPrice: number
  discount?: number
  taxRate?: number
  costPrice?: number
}

export type SaleTotals = {
  /** Per-line computed discount/tax/total (aligned with input order). */
  lines: { discount: number; tax: number; total: number }[]
  subtotal: number
  discount: number
  tax: number
  costTotal: number
  total: number
  profit: number
}

/**
 * Compute sale totals from server-priced lines.
 *
 * - unitPrice is authoritative (the client never dictates price).
 * - line discount is clamped to the line gross so a line total (and its tax)
 *   can never go negative.
 * - orderDiscount is clamped implicitly because total is floored at 0.
 */
export function computeSaleTotals(lines: PricedLine[], orderDiscount = 0): SaleTotals {
  let subtotal = 0
  let lineDiscountSum = 0
  let taxSum = 0
  let costTotal = 0

  const computed = lines.map((l) => {
    const lineGross = l.unitPrice * l.qty
    const discount = Math.min(l.discount ?? 0, lineGross)
    const lineTotal = lineGross - discount
    const lineTax = (lineTotal * (l.taxRate ?? 0)) / 100
    subtotal += lineGross
    lineDiscountSum += discount
    taxSum += lineTax
    costTotal += (l.costPrice ?? 0) * l.qty
    return { discount, tax: round2(lineTax), total: round2(lineTotal + lineTax) }
  })

  const discount = lineDiscountSum + orderDiscount
  const total = Math.max(0, round2(subtotal - discount + taxSum))
  const profit = round2(total - taxSum - costTotal)

  return {
    lines: computed,
    subtotal: round2(subtotal),
    discount: round2(discount),
    tax: round2(taxSum),
    costTotal: round2(costTotal),
    total,
    profit,
  }
}

/** Given change for a sale (never negative). */
export function computeChange(paid: number, total: number): number {
  return Math.max(0, round2(paid - total))
}

/** Outstanding credit for a sale (total − paid, when positive). */
export function dueOf(sale: { total: number; paid: number }): number {
  return Math.max(0, round2(sale.total - sale.paid))
}

/**
 * Next invoice number in a sequence: INV-YYYYMMDD-#### (max+1 per day).
 * Pure — takes the already-matched invoice numbers for the prefix.
 */
export function nextInvoiceNo(prefix: string, existing: string[]): string {
  let max = 0
  for (const n of existing) {
    if (!n.startsWith(prefix)) continue
    const seq = parseInt(n.slice(prefix.length), 10)
    if (Number.isFinite(seq) && seq > max) max = seq
  }
  return `${prefix}${String(max + 1).padStart(4, '0')}`
}

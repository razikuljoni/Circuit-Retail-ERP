'use client'

// ── Refund dialog — full or partial, per line item with a quantity picker ────
// Defaults every line to its remaining refundable qty (full refund); the user
// can lower a qty to 0 to keep that line. Posts the selected quantities + a
// reason to POST /api/sales/[id]/refund, which restores exactly those units.
import { useEffect, useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Undo2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Spinner } from '@/components/shared/page-bits'
import { api } from '@/lib/api'
import { fmtMoney, fmtQty } from '@/lib/format'
import type { Sale } from '@/lib/types'

type RefundResult = Sale & { refundAmount?: number; fullyRefunded?: boolean }

export function RefundDialog({
  sale,
  open,
  onOpenChange,
  onRefunded,
}: {
  sale: Sale | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onRefunded: (sale: Sale) => void
}) {
  const [qtys, setQtys] = useState<Record<string, number>>({})
  const [reason, setReason] = useState('')
  const [pending, setPending] = useState(false)

  // Reset to "refund everything remaining" each time the dialog opens.
  useEffect(() => {
    if (!open || !sale) return
    const next: Record<string, number> = {}
    for (const it of sale.items) {
      const remaining = Math.max(0, Math.round((it.qty - (it.refundedQty ?? 0)) * 100) / 100)
      next[it.id] = remaining
    }
    setQtys(next)
    setReason('')
  }, [open, sale])

  const lines = useMemo(() => {
    if (!sale) return []
    return sale.items.map((it) => {
      const remaining = Math.max(0, Math.round((it.qty - (it.refundedQty ?? 0)) * 100) / 100)
      const selected = qtys[it.id] ?? 0
      const lineRefund = it.qty > 0 ? (it.total * selected) / it.qty : 0
      return { item: it, remaining, selected, lineRefund }
    })
  }, [sale, qtys])

  const totalRefund = lines.reduce((s, l) => s + l.lineRefund, 0)
  const anySelected = lines.some((l) => l.selected > 0)

  const submit = async () => {
    if (!sale) return
    const items = lines
      .filter((l) => l.selected > 0)
      .map((l) => ({ saleItemId: l.item.id, qty: l.selected }))
    if (items.length === 0) {
      toast.error('Select at least one item to refund')
      return
    }
    setPending(true)
    try {
      const updated = await api.post<RefundResult>(`/api/sales/${sale.id}/refund`, {
        items,
        reason: reason.trim() || undefined,
      })
      toast.success(
        updated.fullyRefunded
          ? `Sale ${updated.invoiceNo} fully refunded`
          : `Partial refund on ${updated.invoiceNo}`,
        {
          description: `${fmtMoney(updated.refundAmount ?? totalRefund)} returned · stock restored`,
        }
      )
      onRefunded(updated)
      onOpenChange(false)
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Refund failed')
    } finally {
      setPending(false)
    }
  }

  if (!sale) return null

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md gap-4" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className="font-mono text-sm">Refund {sale.invoiceNo}</DialogTitle>
          <DialogDescription>
            Choose how many of each line to return to stock. Leaving a quantity at 0 keeps that
            item on the sale.
          </DialogDescription>
        </DialogHeader>

        <div className="max-h-[45vh] space-y-2 overflow-y-auto pr-1">
          {lines.map(({ item, remaining, selected }) => (
            <div
              key={item.id}
              className="flex items-center justify-between gap-3 rounded-lg border bg-card/60 px-3 py-2"
            >
              <div className="min-w-0">
                <p className="truncate text-sm font-medium">{item.name}</p>
                <p className="text-xs text-muted-foreground">
                  {item.sku} · {fmtMoney(item.unitPrice)} · {fmtQty(remaining)} of {fmtQty(item.qty)} left to refund
                </p>
              </div>
              <Input
                type="number"
                min={0}
                max={remaining}
                step="1"
                value={selected}
                disabled={remaining <= 0}
                aria-label={`Refund quantity for ${item.name}`}
                className="h-9 w-20 shrink-0 text-right tabular-nums"
                onChange={(e) => {
                  const v = Math.max(0, Math.min(remaining, Number(e.target.value) || 0))
                  setQtys((prev) => ({ ...prev, [item.id]: v }))
                }}
              />
            </div>
          ))}
        </div>

        <div className="space-y-2">
          <Input
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Reason (optional) — e.g. customer changed mind"
            aria-label="Refund reason"
            maxLength={500}
          />
          <div className="flex items-center justify-between rounded-lg bg-muted/60 px-3 py-2 text-sm">
            <span className="text-muted-foreground">Refund total</span>
            <span className="font-bold tabular-nums">{fmtMoney(totalRefund)}</span>
          </div>
        </div>

        <DialogFooter className="gap-2">
          <Button variant="outline" className="h-10" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            variant="destructive"
            className="h-10"
            disabled={pending || !anySelected}
            onClick={() => void submit()}
          >
            {pending ? <Spinner className="mr-1.5" /> : <Undo2 className="size-4" />}
            Refund {fmtMoney(totalRefund)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

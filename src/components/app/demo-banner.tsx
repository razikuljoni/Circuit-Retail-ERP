'use client'

// Demo-only banner: the public Vercel deployment is NOT production.
// Renders nothing outside demo mode so the Docker/LAN install stays clean.
import { Info } from 'lucide-react'

const isDemo =
  process.env.NEXT_PUBLIC_DEMO === '1' ||
  (typeof window !== 'undefined' && window.location.hostname.endsWith('.vercel.app'))

export function DemoBanner() {
  if (!isDemo) return null
  return (
    <div
      role="status"
      className="no-print flex items-center justify-center gap-2 bg-amber-500 px-3 py-1.5 text-center text-xs font-medium text-amber-950"
    >
      <Info className="size-3.5 shrink-0" aria-hidden="true" />
      <span>
        <strong>Demo environment</strong> — data is sample-only and resets periodically. Do not store real records here.
      </span>
    </div>
  )
}

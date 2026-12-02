'use client'

// ── Role sign-in / sign-out control (owner / cashier) ────────────────────────
// Prompts for a PIN, exchanges it at POST /api/auth/login for a signed role
// token, persists the session, and updates the store so the nav + API client
// pick it up immediately. Shows the active role with a sign-out action.
import { useState } from 'react'
import { toast } from 'sonner'
import { LogIn, LogOut, ShieldCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { api } from '@/lib/api'
import { clearSession, getSession, setSession } from '@/lib/auth-client'
import { useUiStore } from '@/store/ui'
import { cn } from '@/lib/utils'

export function RoleControl() {
  const role = useUiStore((s) => s.role)
  const setRole = useUiStore((s) => s.setRole)
  const [busy, setBusy] = useState(false)

  const signIn = async () => {
    const pin = window.prompt('Enter your PIN (owner or cashier):', '')
    if (pin === null || pin === '') return
    setBusy(true)
    try {
      const res = await api.post<{ role: 'owner' | 'cashier'; token: string | null }>(
        '/api/auth/login',
        { pin }
      )
      if (!res.token) {
        toast.error('Server signing is not configured (set ROLE_SECRET)')
        return
      }
      setSession({ role: res.role, token: res.token })
      setRole(res.role)
      toast.success(`Signed in as ${res.role}`, {
        description: res.role === 'cashier' ? 'POS and Sales only' : 'Full access',
      })
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Sign-in failed')
    } finally {
      setBusy(false)
    }
  }

  const signOut = () => {
    clearSession()
    setRole(null)
    toast.success('Signed out')
  }

  // Nothing persisted → offer sign-in.
  if (!role && !getSession()) {
    return (
      <Button
        variant="ghost"
        size="sm"
        className="h-9 gap-1.5 px-2.5 text-xs"
        disabled={busy}
        onClick={() => void signIn()}
        aria-label="Sign in"
        title="Sign in as owner or cashier"
      >
        <LogIn className="size-4" aria-hidden="true" />
        <span className="hidden lg:inline">Sign in</span>
      </Button>
    )
  }

  return (
    <div
      className={cn(
        'flex items-center gap-1 rounded-md border px-2 py-1 text-xs',
        role === 'owner'
          ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
          : 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-400'
      )}
      title={role === 'owner' ? 'Owner — full access' : 'Cashier — POS and Sales only'}
    >
      <ShieldCheck className="size-3.5" aria-hidden="true" />
      <span className="hidden font-medium sm:inline">{role}</span>
      <button
        type="button"
        onClick={signOut}
        aria-label="Sign out"
        title="Sign out"
        className="ml-0.5 rounded p-0.5 opacity-70 transition-opacity hover:opacity-100"
      >
        <LogOut className="size-3.5" aria-hidden="true" />
      </button>
    </div>
  )
}

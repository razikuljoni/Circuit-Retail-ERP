# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
pnpm install            # node ≥20, pnpm ≥9; postinstall runs `prisma generate`
pnpm dev                # dev server http://localhost:3000 (output → dev.log)
pnpm lint               # ESLint — 0 errors required
pnpm typecheck          # tsc --noEmit (excludes tests/, examples/, skills/, download/, tool-results/, agent-ctx/)
pnpm build              # next build + self-assembles standalone bundle (real CI gate)

pnpm db:push            # sync prisma/schema.prisma → SQLite (--accept-data-loss, dev tooling)
pnpm db:seed            # demo data (42 products, 30 days sales)
pnpm backup             # VACUUM INTO → backups/circuit-erp-<timestamp>.db (safe while running)
pnpm restore            # verify + restore backup (stop app first)
```

**No test framework.** Quality gate = lint + typecheck + `next build`, then manual browser verification (light/dark, ~390px mobile, print paths). API types stay accurate in `src/lib/types.ts`.

**Restart the dev server after `prisma generate` or schema push** — stale in-memory Prisma client returns 500s on new fields.

CI (`.github/workflows/ci.yml`): install → lint → typecheck → `db:push` against throwaway `file:/tmp/ci.db` → `pnpm build`.

## Architecture

Single-process monolith: one Next.js server, one SQLite file (`db/custom.db`), zero external services. No auth by design (single-shop, trusted network).

### Single-route SPA

App serves exactly one HTML route (`/`) at `src/app/page.tsx`. Ten views are `React.lazy`-loaded and keyed by URL hash (`#/dashboard`, `#/pos`, `#/sales`, `#/products`, `#/inventory`, `#/expenses`, `#/customers`, `#/suppliers`, `#/reports`, `#/settings`). `page.tsx` mirrors `view ↔ location.hash` both directions (loop-guarded) so refresh/back/forward survive. View key lives in `src/store/ui.ts` (`VIEW_KEYS`). Adding a view = add key to store + lazy map in `page.tsx` + entry in `src/components/app/nav-list.tsx`.

### API layer

~42 route handlers under `src/app/api/**/route.ts`. Conventions (see `src/lib/api-utils.ts`):

- `export const dynamic = "force-dynamic"` on every handler — nothing cached.
- zod validation on all mutating inputs; `bad()` / `zodMsg()` for friendly error JSON; `numParam` for query parsing; P2002 unique-constraint mapping.
- `round2()` for all money (BDT ৳, 2 decimals).
- Transactional writes: sale creation (invoice seq `INV-YYYYMMDD-####`, stock decrement, ledger rows) and refunds (stock restore) run in `$transaction`.
- Snapshots over joins: `SaleItem` / PO items copy name/SKU/price/cost/image at write time (`SetNull` relation) so history never mutates with master data.
- `GET /api` = machine-readable endpoint index; `GET /api/health` = probe (200 ok / 503 degraded).

### Database

Prisma 6 + SQLite. `src/lib/db.ts` picks driver by `DATABASE_URL`:

- `file:` → local SQLite (default dev).
- `libsql://` / `https://` → Turso via `@prisma/adapter-libsql` (auth token from `TURSO_AUTH_TOKEN` / `DATABASE_AUTH_TOKEN` / `TURSO_TOKEN`, or `authToken`/`jwt`/`token` query param stripped from URL).

`db` export is a Proxy that awaits `ensureDbInitialized()` before every model call — lazy init, single shared promise, auto-seeds demo data when a fresh DB has 0 products. Use `import { db } from '@/lib/db'`, never instantiate `PrismaClient` directly.

14 models in `prisma/schema.prisma`: Category, Supplier, Product, StockMovement (immutable ledger: signed qty + before/after + type + reference — every stock change writes a row in the same transaction), Customer, Sale, SaleItem, PurchaseOrder, PurchaseOrderItem, ExpenseCategory, ExpenseTemplate, Expense, Settings (single row `id="main"`), Shift (close persists `totalsJson` snapshot).

### Time & money (hard conventions)

- **Every day window is Dhaka (UTC+6)** regardless of server TZ. Use helpers in `src/lib/format.ts` (`startOfTodayUTC`, `dayKeyToUTCStart/End`, `addDaysUTC`). APIs take `YYYY-MM-DD` day-key `from`/`to` params.
- **Money**: `round2` from `src/lib/api-utils.ts` (server); client mirrors with `r2`/local helpers so previews match persisted values.

### State & data fetching

- **Zustand**: `src/store/ui.ts` (active view + hash sync, sidebar, cached settings), `src/store/pos.ts` (cart, discounts, held carts).
- **Server state**: custom `useApi` hook in `src/hooks/use-api.ts` (fetch + `pollMs` polling) + `useMutation` (pending state) — not react-query, despite the dependency. Toasts via sonner.
- **Forms**: react-hook-form + zod; same zod shapes guard API routes.

### Shift lifecycle (POS core)

One open shift at a time (server-enforced 409 on double-open). Open: `POST /api/shifts {openingFloat, openedBy}`. Close: `POST /api/shifts/[id]/close {countedCash}` → `variance = countedCash − expectedDrawer` where `expectedDrawer = openingFloat + cashSales − cashRefunds` (cash-method expenses reported as `expensesPaid` but **not** deducted — deliberate policy). Close snapshot stored in `Shift.totalsJson` so history/reprints freeze. POS checkout funnels through one `attemptCheckout()` that fetches `GET /api/shifts/current` fresh per click; no open shift → guard dialog auto-resumes checkout after opening. **Fail-open**: if the status fetch errors, checkout proceeds.

### Design system & UI

shadcn/ui (New York style) primitives in `src/components/ui/`, Tailwind CSS v4, framer-motion view transitions, lucide-react icons, sonner toasts. Feature views in `src/components/views/` (+ per-view subdirs); shell chrome in `src/components/app/`; reusable pieces in `src/components/shared/` (stat-card, page-bits, confirm-dialog, product-avatar).

**Print architecture**: live DOM untouched; hidden print clone portalled to `document.body`; printing sets `printing-*` class on `<body>` (e.g. `printing-receipt`, `printing-label`); `@media print` in `globals.css` hides app chrome, shows only matching clone. Receipts, GRN, labels, valuation, P&L, shift reports all use this — no server PDF.

**Images**: no server file storage. Client-side canvas compress (max 640px, JPEG quality ladder) → data URI ≤300,000 chars → `Product.imageUrl`; snapshotted into `SaleItem.imageUrl` inside the sale transaction.

**Notifications**: header bell polls `GET /api/notifications` every 60s (low stock ≤8, out of stock ≤8, open shift, today's totals/refunds, deep links). Dashboard shift strip polls shifts/current every 30s, renders nothing when no shift.

### Hard limits (deliberate)

Shift history ≤50 rows · image data URI ≤300KB · daily report range ≤366 days · list endpoints paginated via `limit`/`offset` · dashboard low-stock list ≤12.

## Conventions

- **worklog.md**: append a dated section (task, agent, work log, verification, stage summary) per completed task — institutional memory for agent-assisted work. Never overwrite prior entries.
- **Commits**: Conventional Commits (`feat(pos):`, `fix:`, `docs:`).
- **Schema changes**: additive preferred; document + push with `pnpm db:push`.
- **API changes**: keep `src/lib/types.ts` accurate (single source of truth for request/response DTOs).
- Docs that must stay in sync with behavior: README API/structure tables, `docs/ARCHITECTURE.md`, `docs/DEPLOYMENT.md`, `docs/OPERATIONS.md`.
- `AGENTS.md` mirrors this guidance for other agent tooling — keep both aligned when conventions change.

## More detail

- `docs/ARCHITECTURE.md` — module map, subsystem diagrams, extension points
- `docs/OPERATIONS.md` — backups, restore, reseeding, schema-change runbook, common errors
- `docs/DEPLOYMENT.md` — Docker Compose, bare metal, reverse proxy, monitoring
- `CONTRIBUTING.md` — PR checklist, browser verification expectations

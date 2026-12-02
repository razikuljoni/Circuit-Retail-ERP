import { PrismaClient } from '@prisma/client'
import { PrismaLibSQL } from '@prisma/adapter-libsql'
import { createClient } from '@libsql/client'
import { runSeed } from './seed'

const globalForPrisma = globalThis as unknown as { prisma: PrismaClient }

function createPrismaInstance(): PrismaClient {
  const url = process.env.DATABASE_URL ?? ''
  let authToken =
    process.env.TURSO_AUTH_TOKEN ??
    process.env.DATABASE_AUTH_TOKEN ??
    process.env.TURSO_TOKEN

  if (url.startsWith('libsql://') || url.startsWith('https://')) {
    let cleanUrl = url
    try {
      const parsed = new URL(url)
      const tokenInUrl =
        parsed.searchParams.get('authToken') ||
        parsed.searchParams.get('jwt') ||
        parsed.searchParams.get('token')
      if (tokenInUrl) {
        if (!authToken) {
          authToken = tokenInUrl
        }
        parsed.searchParams.delete('authToken')
        parsed.searchParams.delete('jwt')
        parsed.searchParams.delete('token')
        cleanUrl = parsed.toString()
      }
    } catch {
      // Ignore URL parse error
    }

    console.log('⚡ Connecting to Turso (libSQL) remote database...')
    const clientOptions: { url: string; authToken?: string } = { url: cleanUrl }
    if (authToken) {
      clientOptions.authToken = authToken
    } else {
      console.warn(
        '⚠️ Warning: Connecting to Turso remote URL but no auth token was found!\n' +
          '👉 Please append ?authToken=<your_token> to DATABASE_URL in .env, or set TURSO_AUTH_TOKEN=<your_token>.'
      )
    }

    const adapter = new PrismaLibSQL(clientOptions)
    return new PrismaClient({ adapter })
  }

  return new PrismaClient()
}

const prismaInstance = globalForPrisma.prisma || createPrismaInstance()
if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = prismaInstance

let isInitialized = false
let initPromise: Promise<void> | null = null

export async function ensureDbInitialized() {
  if (isInitialized) return
  if (initPromise) return initPromise

  initPromise = (async () => {
    try {
      // Verify connectivity. Schema comes from `pnpm db:push` / migrate — there
      // is deliberately NO runtime DDL here (it used to duplicate schema.prisma
      // by hand and drift out of sync).
      await prismaInstance.settings.count()

      // Ensure the default single-row settings record exists (idempotent).
      await prismaInstance.settings.upsert({
        where: { id: 'main' },
        create: {
          id: 'main',
          storeName: 'Circuit Electronics & More',
          address: 'Shop 12, Bashundhara City Complex, Panthapath, Dhaka 1215',
          phone: '+880 1711-000000',
          currency: '৳',
          currencyCode: 'BDT',
          taxRate: 0,
          receiptFooter: 'Thank you for shopping at Circuit!',
        },
        update: {},
      })

      // Auto-seed ONLY on a genuinely empty database AND only when an explicit
      // demo flag is set. Never seed (runSeed wipes everything) on a production
      // database by accident.
      try {
        const wantsDemo = process.env.AUTO_SEED === '1' || process.env.DEMO_MODE === '1'
        const prodCount = await prismaInstance.product.count()
        if (prodCount === 0 && wantsDemo) {
          console.log('🌱 Fresh demo database detected — seeding demo dataset...')
          await runSeed()
        } else if (prodCount === 0) {
          console.log('ℹ️ Empty database, demo auto-seed disabled (set AUTO_SEED=1 to enable).')
        }
      } catch (seedErr) {
        console.warn('⚠️ Auto-seed skipped:', seedErr)
      }

      isInitialized = true
    } catch (err) {
      console.error(
        '❌ Database not initialized — run `pnpm db:push` to create the schema, then restart.',
        err
      )
      initPromise = null
      throw err
    }
  })()

  return initPromise
}

export const db: PrismaClient = new Proxy(prismaInstance, {
  get(target, prop, receiver) {
    const val = Reflect.get(target, prop, receiver)
    if (typeof val === 'object' && val !== null) {
      return new Proxy(val, {
        get(modelTarget, modelProp, modelReceiver) {
          const fn = Reflect.get(modelTarget, modelProp, modelReceiver)
          if (typeof fn === 'function') {
            return async (...args: unknown[]) => {
              await ensureDbInitialized()
              return fn.apply(modelTarget, args)
            }
          }
          return fn
        },
      })
    }
    if (typeof val === 'function') {
      return async (...args: unknown[]) => {
        await ensureDbInitialized()
        return val.apply(target, args)
      }
    }
    return val
  },
})

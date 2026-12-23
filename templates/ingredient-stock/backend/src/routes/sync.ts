import { HttpError, json, route } from '../lib/app.ts'
import { db, type Statement } from '../lib/db.ts'
import { IntegrationError, nangoRequest } from '../lib/integrations.ts'
import {
  addDays,
  give,
  integrationReady,
  MANAGE,
  openBatches,
  readSetting,
  readSettings,
  round,
  shortfall,
  take,
  writeSetting,
  type Settings,
} from '../lib/stock.ts'
import { jsonBody, optionalString, requiredNumber } from '../lib/validate.ts'
import type { Location } from '../lib/types.ts'

// Sync with HitPay: there are no webhooks, so every time the app is opened the page calls POST /api/sync until it
// answers `more: false`. Each call reads completed HitPay orders since the last sync and takes each new order's
// ingredients from the stock of its location, once: synced_orders remembers every order it read. Orders before the
// app's first sync are never applied, so installing the app does not take a business's whole sales history.
//
// The orders API's paging and line items are read defensively (see orderPage and orderLines): its docs do not
// describe them fully.

const PER_PAGE = 50
/** Pages one call reads, so a call stays well within the 30-second limit. The page calls again for the rest. */
const PAGES_PER_CALL = 4
/** Canceled orders this many days back are checked, and their stock is given back. */
const CANCEL_DAYS = 7

type HitPayLineItem = {
  id?: string
  name?: string | null
  item_type?: string | null
  quantity?: number | string | null
  related_id?: string | null
  variation_id?: string | null
  product_variation_id?: string | null
  params?: Record<string, unknown> | null
}

type HitPayOrder = {
  id: string
  order_display_number?: string | number | null
  status?: string | null
  location_id?: string | null
  created_at: string
  line_items?: HitPayLineItem[] | null
}

type OrderPage = { data?: HitPayOrder[]; meta?: { current_page?: number; last_page?: number }; links?: { next?: string | null } } | HitPayOrder[]

/** A product line of an order. variationId is set when HitPay says which variation was sold. */
export type OrderLine = { productId: string; variationId: string | null; name: string; quantity: number }

export type SyncResult =
  | { status: 'waiting' }
  | { status: 'ready'; more: boolean; nextPage?: number; applied: number; waiting: number; reversed: number; lastSyncedAt: string; firstSync: boolean }

function orderLines(order: HitPayOrder): OrderLine[] {
  return (order.line_items ?? [])
    .filter((item) => (item.item_type ?? 'product') === 'product' && item.related_id)
    .map((item) => {
      const params = item.params ?? {}
      const variation = item.variation_id ?? item.product_variation_id ?? (typeof params.variation_id === 'string' ? params.variation_id : null)
      return { productId: String(item.related_id), variationId: variation ? String(variation) : null, name: item.name?.trim() || 'Product', quantity: Number(item.quantity ?? 1) || 0 }
    })
    .filter((line) => line.quantity > 0)
}

async function orderPage(host: Parameters<typeof nangoRequest>[0], query: Record<string, string | number | (string | number)[]>) {
  let response
  try {
    response = await nangoRequest<OrderPage>(host, { integration: 'hitpay', path: '/v1/orders', query })
  } catch (error) {
    if (error instanceof IntegrationError) throw new HttpError(502, `HitPay: ${error.message}`)
    throw error
  }
  if (!response) return null
  const body = response.body
  const orders = Array.isArray(body) ? body : (body.data ?? [])
  const meta = Array.isArray(body) ? undefined : body.meta
  const next = Array.isArray(body) ? undefined : body.links?.next
  const more = meta?.last_page !== undefined && meta.current_page !== undefined ? meta.current_page < meta.last_page : next ? true : orders.length >= PER_PAGE
  return { orders, more }
}

type RecipeIndex = { byVariation: Map<string, Map<string, number>>; byProduct: Map<string, Map<string, number>> }

async function recipeIndex(): Promise<RecipeIndex> {
  const result = await db.execute('SELECT r.product_id, r.variation_id, r.ingredient_id, r.quantity FROM recipe_lines r JOIN ingredients i ON i.id = r.ingredient_id WHERE i.archived_at IS NULL')
  const index: RecipeIndex = { byVariation: new Map(), byProduct: new Map() }
  for (const row of result.rows) {
    const map = row.variation_id == null ? index.byProduct : index.byVariation
    const key = String(row.variation_id ?? row.product_id)
    const lines = map.get(key) ?? new Map<string, number>()
    lines.set(String(row.ingredient_id), Number(row.quantity))
    map.set(key, lines)
  }
  return index
}

/** What one order uses of each ingredient. A variation's own recipe wins over its product's recipe. */
function usage(lines: OrderLine[], recipes: RecipeIndex): Map<string, number> {
  const total = new Map<string, number>()
  for (const line of lines) {
    // related_id may be the variation itself: try it as one too.
    const recipe =
      (line.variationId ? recipes.byVariation.get(line.variationId) : undefined) ?? recipes.byVariation.get(line.productId) ?? recipes.byProduct.get(line.productId)
    if (!recipe) continue
    for (const [ingredientId, quantity] of recipe) total.set(ingredientId, round((total.get(ingredientId) ?? 0) + quantity * line.quantity))
  }
  return total
}

type OrderEntry = { id: string; number: string | null; locationId: string | null; lines: OrderLine[]; orderedAt: string }

/**
 * The statements that record an order with a status. A plain INSERT: if another sync recorded the order first, the
 * transaction it is part of fails as a whole, so an order's stock is never taken twice. An order that waited for a
 * location is deleted first, so it can be inserted again as applied.
 */
function recordOrder(order: OrderEntry, status: 'applied' | 'waiting_location' | 'reversed', replacing: 'waiting_location' | 'applied' | null = null): Statement[] {
  const insert: Statement = {
    sql: 'INSERT INTO synced_orders (order_id, order_number, location_id, status, lines, ordered_at, synced_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    args: [order.id, order.number, order.locationId, status, JSON.stringify(order.lines), order.orderedAt, new Date().toISOString()],
  }
  return replacing ? [{ sql: 'DELETE FROM synced_orders WHERE order_id = ? AND status = ?', args: [order.id, replacing] }, insert] : [insert]
}

/** Runs a transaction that records an order; false when another sync recorded it first. */
async function once(statements: Statement[]): Promise<boolean> {
  try {
    await db.batch(statements)
    return true
  } catch (error) {
    if (/UNIQUE|PRIMARY KEY|SQLITE_CONSTRAINT/i.test(String(error))) return false
    throw error
  }
}

/** Takes an order's ingredients at its location and records it, in one transaction. */
async function applyOrder(order: OrderEntry & { locationId: string }, recipes: RecipeIndex, replacing: 'waiting_location' | null = null): Promise<boolean> {
  const at = new Date().toISOString()
  const statements: Statement[] = recordOrder(order, 'applied', replacing)
  for (const [ingredientId, amount] of usage(order.lines, recipes)) {
    if (amount <= 0) continue
    const movement = { ingredientId, locationId: order.locationId, kind: 'sale' as const, refId: order.id, note: order.number ? `Order #${order.number}` : null, byName: 'HitPay', at }
    statements.push(...take(movement, amount, await openBatches(ingredientId, order.locationId)))
  }
  return once(statements)
}

/**
 * Gives back what a canceled order took, into the batches it came from. When the stock has since gone below zero,
 * the returned stock covers that first: later sales already used it, so only the rest goes back into batches.
 */
async function reverseOrder(order: OrderEntry): Promise<boolean> {
  const taken = await db.execute({
    sql: "SELECT ingredient_id, location_id, batch_id, quantity FROM movements WHERE ref_id = ? AND kind = 'sale' ORDER BY batch_id IS NOT NULL",
    args: [order.id],
  })
  const at = new Date().toISOString()
  const statements: Statement[] = recordOrder(order, 'reversed', 'applied')
  const uncovered = new Map<string, number>()
  for (const row of taken.rows) {
    const key = `${row.ingredient_id}|${row.location_id}`
    if (!uncovered.has(key)) uncovered.set(key, await shortfall(String(row.ingredient_id), String(row.location_id)))
  }
  for (const row of taken.rows) {
    const movement = {
      ingredientId: String(row.ingredient_id),
      locationId: String(row.location_id),
      kind: 'sale_reversed' as const,
      refId: order.id,
      note: order.number ? `Order #${order.number} canceled` : 'Order canceled',
      byName: 'HitPay',
      at,
    }
    const amount = -Number(row.quantity)
    const key = `${row.ingredient_id}|${row.location_id}`
    const covers = Math.min(amount, uncovered.get(key) ?? 0)
    uncovered.set(key, round((uncovered.get(key) ?? 0) - covers))
    statements.push(...give(movement, amount, row.batch_id == null ? null : String(row.batch_id), round(amount - covers)))
  }
  return once(statements)
}

function entryOf(row: Record<string, unknown>): OrderEntry {
  return {
    id: String(row.order_id),
    number: row.order_number == null ? null : String(row.order_number),
    locationId: row.location_id == null ? null : String(row.location_id),
    lines: JSON.parse(String(row.lines)) as OrderLine[],
    orderedAt: String(row.ordered_at),
  }
}

/** /api/sync: one step of a sync with HitPay (anyone), and the sync's state (GET). */
export const sync = {
  GET: route(async () => {
    const [lastSyncedAt, syncFrom, waiting] = await Promise.all([
      readSetting('last_synced_at'),
      readSetting('sync_from'),
      db.execute("SELECT count(*) AS total FROM synced_orders WHERE status = 'waiting_location'"),
    ])

    // Products sold in the last 30 days that no recipe covers, so a manager can add their recipes.
    const recent = await db.execute({
      sql: "SELECT lines FROM synced_orders WHERE status = 'applied' AND ordered_at >= ? ORDER BY ordered_at DESC LIMIT 500",
      args: [new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()],
    })
    const recipes = await recipeIndex()
    const unmatched = new Map<string, { productId: string; name: string; sold: number }>()
    for (const row of recent.rows) {
      for (const line of JSON.parse(String(row.lines)) as OrderLine[]) {
        if (usage([line], recipes).size > 0) continue
        const entry = unmatched.get(line.productId) ?? { productId: line.productId, name: line.name, sold: 0 }
        entry.sold = round(entry.sold + line.quantity)
        unmatched.set(line.productId, entry)
      }
    }

    return json({
      lastSyncedAt,
      syncFrom,
      waitingLocation: Number(waiting.rows[0]?.total ?? 0),
      unmatched: [...unmatched.values()].sort((a, b) => b.sold - a.sold).slice(0, 20),
    })
  }),

  POST: route(async (c) => {
    if (!(await integrationReady(c.host, 'hitpay'))) return json<SyncResult>({ status: 'waiting' })
    const body = await jsonBody(c.req).catch(() => ({}) as Record<string, unknown>)
    const page = Math.round(requiredNumber(body.page ?? 1, 'Page', { min: 1, max: 1000 }))
    const now = new Date().toISOString()

    // The first sync only marks where syncing starts.
    const syncFrom = await readSetting('sync_from')
    if (!syncFrom) {
      await db.batch([writeSetting('sync_from', now), writeSetting('last_synced_at', now)])
      return json<SyncResult>({ status: 'ready', more: false, applied: 0, waiting: 0, reversed: 0, lastSyncedAt: now, firstSync: true })
    }

    const settings = await readSettings()
    const lastSyncedAt = (await readSetting('last_synced_at')) ?? syncFrom
    // HitPay filters by day in the business's time zone: a day either side covers any offset, and synced_orders
    // skips what was read before.
    const dateFrom = addDays(lastSyncedAt.slice(0, 10), -1)
    const dateTo = addDays(now.slice(0, 10), 1)
    const recipes = await recipeIndex()
    let applied = 0
    let waiting = 0
    let reversed = 0
    let more = false
    // The next page to read. It moves on only after a page is read, so the next call starts where this one stopped.
    let current = page

    const seen = new Set<string>()
    for (let read = 0; read < PAGES_PER_CALL; read++) {
      const result = await orderPage(c.host, { 'statuses[]': ['completed'], dateFrom, dateTo, page: current, perPage: PER_PAGE, per_page: PER_PAGE })
      if (!result) return json<SyncResult>({ status: 'waiting' })
      // A page with nothing new means the API did not page: stop rather than read the same orders again.
      const fresh = result.orders.filter((order) => !seen.has(order.id))
      fresh.forEach((order) => seen.add(order.id))
      if (fresh.length > 0) {
        const known = await db.execute({
          sql: `SELECT order_id FROM synced_orders WHERE order_id IN (${fresh.map(() => '?').join(', ')})`,
          args: fresh.map((order) => order.id),
        })
        const done = new Set(known.rows.map((row) => String(row.order_id)))
        for (const order of fresh) {
          if (done.has(order.id) || Date.parse(order.created_at) < Date.parse(syncFrom)) continue
          const lines = orderLines(order)
          const locationId = order.location_id || settings.onlineLocationId
          const entry = { id: order.id, number: order.order_display_number == null ? null : String(order.order_display_number), lines, orderedAt: new Date(Date.parse(order.created_at)).toISOString() }
          if (locationId) {
            if (await applyOrder({ ...entry, locationId }, recipes)) applied++
          } else if (await once(recordOrder({ ...entry, locationId: null }, 'waiting_location'))) {
            waiting++
          }
        }
      }
      more = result.more && fresh.length > 0
      current++
      if (!more) break
    }

    if (!more) {
      reversed = await reverseCanceled(c.host, now)
      if (settings.onlineLocationId) applied += await applyWaiting(settings, recipes)
      await db.execute(writeSetting('last_synced_at', now))
    }
    return json<SyncResult>({ status: 'ready', more, applied, waiting, reversed, lastSyncedAt: more ? lastSyncedAt : now, firstSync: false, ...(more ? { nextPage: current } : {}) })
  }),
}

async function reverseCanceled(host: Parameters<typeof nangoRequest>[0], now: string): Promise<number> {
  const result = await orderPage(host, { 'statuses[]': ['canceled'], dateFrom: addDays(now.slice(0, 10), -CANCEL_DAYS), dateTo: addDays(now.slice(0, 10), 1), page: 1, perPage: PER_PAGE, per_page: PER_PAGE })
  if (!result || result.orders.length === 0) return 0
  const applied = await db.execute({
    sql: `SELECT * FROM synced_orders WHERE status = 'applied' AND order_id IN (${result.orders.map(() => '?').join(', ')})`,
    args: result.orders.map((order) => order.id),
  })
  let reversed = 0
  for (const row of applied.rows) if (await reverseOrder(entryOf(row as Record<string, unknown>))) reversed++
  return reversed
}

/** Orders that waited for a location, applied now that online orders have one. */
async function applyWaiting(settings: Settings, recipes: RecipeIndex): Promise<number> {
  const waiting = await db.execute("SELECT * FROM synced_orders WHERE status = 'waiting_location' ORDER BY ordered_at LIMIT 100")
  let applied = 0
  for (const row of waiting.rows) {
    if (await applyOrder({ ...entryOf(row as Record<string, unknown>), locationId: settings.onlineLocationId! }, recipes, 'waiting_location')) applied++
  }
  return applied
}

/** /api/settings: where online orders take stock from, and how many days ahead counts as expiring soon. */
export const settingsRoute = {
  GET: route(async () => json(await readSettings())),

  PUT: route(
    async (c) => {
      const body = await jsonBody(c.req)
      const onlineLocationId = optionalString(body.onlineLocationId, 'Location for online orders', 100)
      if (onlineLocationId) {
        const { locations } = await c.host.get<{ locations: Location[] }>('/locations')
        if (!locations.some((location) => location.id === onlineLocationId)) throw new HttpError(400, 'That location does not exist.')
      }
      const expiringDays = Math.round(requiredNumber(body.expiringDays ?? 3, 'Expiring soon', { min: 0, max: 60 }))
      await db.batch([writeSetting('online_location_id', onlineLocationId), writeSetting('expiring_days', String(expiringDays))])
      return json(await readSettings())
    },
    { permission: MANAGE },
  ),
}

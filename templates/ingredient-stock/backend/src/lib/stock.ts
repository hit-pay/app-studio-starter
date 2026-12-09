import { HttpError } from './app.ts'
import { db, type Statement } from './db.ts'
import type { Host } from './host.ts'
import { listIntegrations } from './integrations.ts'
import type { RoleTitle, User } from './types.ts'

// What the Ingredient Stock app stores, as the API returns it, and the helpers its routes share. Quantities are in
// the ingredient's own unit. Stock is per location: a sale takes from the location of its HitPay order.

/** Roles that manage ingredients, recipes and settings. Everyone else receives, wastes and counts stock. */
export const MANAGERS: RoleTitle[] = ['Owner', 'Admin', 'Manager']

export const UNITS = ['g', 'kg', 'ml', 'l', 'pcs', 'pack', 'bottle', 'can', 'box', 'tray'] as const

export type MovementKind = 'sale' | 'sale_reversed' | 'received' | 'waste' | 'count'

export type StockStatus = 'ok' | 'low' | 'out'

export type Ingredient = {
  id: string
  name: string
  unit: string
  minQuantity: number
  shelfLifeDays: number | null
  /** Products and variations whose recipe uses it. */
  recipeCount: number
}

export type StockRow = {
  ingredientId: string
  name: string
  unit: string
  minQuantity: number
  shelfLifeDays: number | null
  quantity: number
  status: StockStatus
  /** The earliest expiry of stock still left, YYYY-MM-DD. */
  nextExpiry: string | null
  /** Left in batches that expire within the expiring-soon window, today included. */
  expiringQuantity: number
  /** Left in batches whose expiry has passed. */
  expiredQuantity: number
}

export type Batch = {
  id: string
  ingredientId: string
  locationId: string
  quantity: number
  remaining: number
  receivedAt: string
  expiresOn: string | null
  note: string | null
  receivedByName: string
}

export type Movement = {
  id: string
  ingredientId: string
  ingredientName: string
  unit: string
  locationId: string
  quantity: number
  kind: MovementKind
  refId: string | null
  note: string | null
  byName: string
  createdAt: string
}

export type Settings = {
  /** Where a HitPay order with no location takes its stock from (online orders). Null: those orders wait. */
  onlineLocationId: string | null
  /** Stock expiring within this many days counts as expiring soon. */
  expiringDays: number
}

export function isManager(user: User): boolean {
  return (MANAGERS as readonly string[]).includes(user.role?.title ?? '')
}

export function displayName(user: User): string {
  return user.name?.trim() || user.email
}

/** Quantities keep three decimals, enough for grams of a kilo or millilitres of a litre. */
export function round(value: number): number {
  return Math.round(value * 1000) / 1000
}

/** `YYYY-MM-DD`, from the browser so expiry follows the business's day. */
export function day(value: unknown, field: string): string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value))) {
    throw new HttpError(400, `${field} must be a date.`)
  }
  return value
}

export function addDays(date: string, days: number): string {
  const next = new Date(`${date}T00:00:00Z`)
  next.setUTCDate(next.getUTCDate() + days)
  return next.toISOString().slice(0, 10)
}

export function statusOf(quantity: number, minQuantity: number): StockStatus {
  if (quantity <= 0) return 'out'
  if (quantity <= minQuantity) return 'low'
  return 'ok'
}

/**
 * Whether the owner allowed `key` for this app and it is connected. A route checks this before calling the
 * integration, so the page can show "Waiting for access" instead of an error.
 */
export async function integrationReady(host: Host, key: string): Promise<boolean> {
  const { integrations } = await listIntegrations(host)
  const integration = integrations.find((item) => item.key === key)
  return integration?.status === 'granted' && integration.connected && !integration.needs_reconnect
}

type Row = Record<string, unknown>

export async function findIngredient(id: string): Promise<{ id: string; name: string; unit: string; shelfLifeDays: number | null }> {
  const result = await db.execute({ sql: 'SELECT id, name, unit, shelf_life_days FROM ingredients WHERE id = ? AND archived_at IS NULL', args: [id] })
  const row = result.rows[0] as Row | undefined
  if (!row) throw new HttpError(404, 'Ingredient not found.')
  return { id: String(row.id), name: String(row.name), unit: String(row.unit), shelfLifeDays: row.shelf_life_days == null ? null : Number(row.shelf_life_days) }
}

// Settings ------------------------------------------------------------------------------------------------------

export async function readSetting(key: string): Promise<string | null> {
  const result = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: [key] })
  const row = result.rows[0] as Row | undefined
  return row ? String(row.value) : null
}

export function writeSetting(key: string, value: string | null): Statement {
  return value === null
    ? { sql: 'DELETE FROM settings WHERE key = ?', args: [key] }
    : { sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', args: [key, value] }
}

export async function readSettings(): Promise<Settings> {
  const [onlineLocationId, expiringDays] = await Promise.all([readSetting('online_location_id'), readSetting('expiring_days')])
  return { onlineLocationId, expiringDays: expiringDays === null ? 3 : Number(expiringDays) }
}

// Moving stock --------------------------------------------------------------------------------------------------

export type MovementInput = {
  ingredientId: string
  locationId: string
  kind: MovementKind
  refId?: string | null
  note?: string | null
  byName: string
  at: string
}

function movement(input: MovementInput, quantity: number, batchId: string | null): Statement {
  return {
    sql: `INSERT INTO movements (id, ingredient_id, location_id, quantity, kind, batch_id, ref_id, note, by_name, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [crypto.randomUUID(), input.ingredientId, input.locationId, round(quantity), input.kind, batchId, input.refId ?? null, input.note ?? null, input.byName, input.at],
  }
}

function level(input: MovementInput, change: number): Statement {
  return {
    sql: `INSERT INTO stock_levels (ingredient_id, location_id, quantity, updated_at) VALUES (?, ?, ?, ?)
          ON CONFLICT (ingredient_id, location_id) DO UPDATE SET quantity = round(quantity + excluded.quantity, 3), updated_at = excluded.updated_at`,
    args: [input.ingredientId, input.locationId, round(change), input.at],
  }
}

/** Batches of an ingredient at a location that still have stock, the one that expires first first. */
export async function openBatches(ingredientId: string, locationId: string): Promise<{ id: string; remaining: number }[]> {
  const result = await db.execute({
    sql: `SELECT id, remaining FROM batches WHERE ingredient_id = ? AND location_id = ? AND remaining > 0
          ORDER BY expires_on IS NULL, expires_on, received_at`,
    args: [ingredientId, locationId],
  })
  return result.rows.map((row) => ({ id: String(row.id), remaining: Number(row.remaining) }))
}

/**
 * Statements that take `amount` from a location's stock: from the given batches in order (the one that expires
 * first first), then from stock no batch covers, which can take the level below zero. One movement per batch.
 */
export function take(input: MovementInput, amount: number, batches: { id: string; remaining: number }[]): Statement[] {
  const statements: Statement[] = [level(input, -amount)]
  let left = round(amount)
  for (const batch of batches) {
    if (left <= 0) break
    const used = round(Math.min(left, batch.remaining))
    if (used <= 0) continue
    statements.push({ sql: 'UPDATE batches SET remaining = max(0, round(remaining - ?, 3)) WHERE id = ?', args: [used, batch.id] })
    statements.push(movement(input, -used, batch.id))
    left = round(left - used)
  }
  if (left > 0) statements.push(movement(input, -left, null))
  return statements
}

/**
 * Statements that add `amount` to a location's stock, into a batch when there is one. `intoBatch` is the part that
 * stays in the batch: less than `amount` when the stock was below zero, because that part was already sold.
 */
export function give(input: MovementInput, amount: number, batchId: string | null, intoBatch = amount): Statement[] {
  const statements: Statement[] = [level(input, amount), movement(input, amount, batchId)]
  if (batchId && intoBatch > 0) statements.push({ sql: 'UPDATE batches SET remaining = round(remaining + ?, 3) WHERE id = ?', args: [round(intoBatch), batchId] })
  return statements
}

/** How far below zero a location's stock is: what was sold or used before it was received. */
export async function shortfall(ingredientId: string, locationId: string): Promise<number> {
  return Math.max(0, -(await stockLevel(ingredientId, locationId)))
}

/** The statement that starts a batch; pair it with give() for the same id. */
export function newBatch(batch: { id: string; ingredientId: string; locationId: string; quantity: number; expiresOn: string | null; note: string | null; byName: string; at: string }): Statement {
  return {
    sql: `INSERT INTO batches (id, ingredient_id, location_id, quantity, remaining, received_at, expires_on, note, received_by_name)
          VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?)`,
    args: [batch.id, batch.ingredientId, batch.locationId, round(batch.quantity), batch.at, batch.expiresOn, batch.note, batch.byName],
  }
}

export async function stockLevel(ingredientId: string, locationId: string): Promise<number> {
  const result = await db.execute({ sql: 'SELECT quantity FROM stock_levels WHERE ingredient_id = ? AND location_id = ?', args: [ingredientId, locationId] })
  const row = result.rows[0] as Row | undefined
  return row ? Number(row.quantity) : 0
}

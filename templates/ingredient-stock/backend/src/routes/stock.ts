import { HttpError, json, route } from '../lib/app.ts'
import { db, type Statement } from '../lib/db.ts'
import {
  addDays,
  day,
  displayName,
  findIngredient,
  give,
  newBatch,
  openBatches,
  readSettings,
  round,
  shortfall,
  statusOf,
  stockLevel,
  take,
  type Batch,
  type Movement,
  type MovementKind,
  type StockRow,
} from '../lib/stock.ts'
import { jsonBody, oneOf, optionalString, requiredNumber, requiredString } from '../lib/validate.ts'

type Row = Record<string, unknown>

const MAX_QUANTITY = 1_000_000

function toBatch(row: Row): Batch {
  return {
    id: String(row.id),
    ingredientId: String(row.ingredient_id),
    locationId: String(row.location_id),
    quantity: Number(row.quantity),
    remaining: Number(row.remaining),
    receivedAt: String(row.received_at),
    expiresOn: row.expires_on == null ? null : String(row.expires_on),
    note: row.note == null ? null : String(row.note),
    receivedByName: String(row.received_by_name),
  }
}

/** /api/stock?locationId=&today=: every ingredient's stock at one location, with what is expiring. */
export const stock = {
  GET: route(async (c) => {
    const locationId = requiredString(c.query.get('locationId'), 'Location', 100)
    const today = day(c.query.get('today'), 'Today')
    const { expiringDays } = await readSettings()
    const soon = addDays(today, expiringDays)

    const result = await db.execute({
      sql: `SELECT i.id, i.name, i.unit, i.min_quantity, i.shelf_life_days,
                   coalesce(s.quantity, 0) AS quantity,
                   (SELECT min(b.expires_on) FROM batches b WHERE b.ingredient_id = i.id AND b.location_id = ? AND b.remaining > 0) AS next_expiry,
                   (SELECT coalesce(sum(b.remaining), 0) FROM batches b WHERE b.ingredient_id = i.id AND b.location_id = ? AND b.remaining > 0
                      AND b.expires_on >= ? AND b.expires_on <= ?) AS expiring,
                   (SELECT coalesce(sum(b.remaining), 0) FROM batches b WHERE b.ingredient_id = i.id AND b.location_id = ? AND b.remaining > 0
                      AND b.expires_on < ?) AS expired
            FROM ingredients i
            LEFT JOIN stock_levels s ON s.ingredient_id = i.id AND s.location_id = ?
            WHERE i.archived_at IS NULL
            ORDER BY lower(i.name)`,
      args: [locationId, locationId, today, soon, locationId, today, locationId],
    })

    const rows: StockRow[] = result.rows.map((row) => {
      const quantity = Number(row.quantity)
      const minQuantity = Number(row.min_quantity)
      return {
        ingredientId: String(row.id),
        name: String(row.name),
        unit: String(row.unit),
        minQuantity,
        shelfLifeDays: row.shelf_life_days == null ? null : Number(row.shelf_life_days),
        quantity,
        status: statusOf(quantity, minQuantity),
        nextExpiry: row.next_expiry == null ? null : String(row.next_expiry),
        expiringQuantity: Number(row.expiring),
        expiredQuantity: Number(row.expired),
      }
    })
    return json({ rows, expiringDays })
  }),
}

/** /api/stock/batches?locationId=&ingredientId=: batches with stock left at a location, the one that expires first first. */
export const batches = {
  GET: route(async (c) => {
    const locationId = requiredString(c.query.get('locationId'), 'Location', 100)
    const ingredientId = optionalString(c.query.get('ingredientId'), 'Ingredient', 100)
    const result = await db.execute({
      sql: `SELECT * FROM batches WHERE location_id = ? AND remaining > 0${ingredientId ? ' AND ingredient_id = ?' : ''}
            ORDER BY expires_on IS NULL, expires_on, received_at LIMIT 200`,
      args: ingredientId ? [locationId, ingredientId] : [locationId],
    })
    return json(result.rows.map((row) => toBatch(row as Row)))
  }),
}

/** /api/stock/receive: `{ ingredientId, locationId, quantity, expiresOn?, note? }`, a delivery as a new batch. */
export const receive = {
  POST: route(async (c) => {
    const body = await jsonBody(c.req)
    const ingredient = await findIngredient(requiredString(body.ingredientId, 'Ingredient', 100))
    const locationId = requiredString(body.locationId, 'Location', 100)
    const quantity = round(requiredNumber(body.quantity, 'Quantity', { min: 0.001, max: MAX_QUANTITY }))
    const expiresOn = body.expiresOn ? day(body.expiresOn, 'Expiry date') : null
    const note = optionalString(body.note, 'Note', 200)
    const byName = displayName(c.user)
    const at = new Date().toISOString()
    const id = crypto.randomUUID()

    const movement = { ingredientId: ingredient.id, locationId, kind: 'received' as const, note, byName, at }
    // Stock below zero was sold before this delivery was recorded, so that part of it is already used.
    const used = Math.min(quantity, await shortfall(ingredient.id, locationId))
    await db.batch([newBatch({ id, ingredientId: ingredient.id, locationId, quantity, expiresOn, note, byName, at }), ...give(movement, quantity, id, round(quantity - used))])
    return json({ ok: true as const, quantity: await stockLevel(ingredient.id, locationId) }, 201)
  }),
}

/** /api/stock/waste: `{ ingredientId, locationId, quantity, reason, batchId? }`, stock thrown away. */
export const waste = {
  POST: route(async (c) => {
    const body = await jsonBody(c.req)
    const ingredient = await findIngredient(requiredString(body.ingredientId, 'Ingredient', 100))
    const locationId = requiredString(body.locationId, 'Location', 100)
    const quantity = round(requiredNumber(body.quantity, 'Quantity', { min: 0.001, max: MAX_QUANTITY }))
    const reason = requiredString(body.reason, 'Reason', 200)
    const batchId = optionalString(body.batchId, 'Batch', 100)

    let from = await openBatches(ingredient.id, locationId)
    if (batchId) {
      const batch = from.find((item) => item.id === batchId)
      if (!batch) throw new HttpError(404, 'That batch has no stock left.')
      if (quantity > batch.remaining) throw new HttpError(400, `That batch has ${batch.remaining} ${ingredient.unit} left.`)
      from = [batch]
    }
    await db.batch(take({ ingredientId: ingredient.id, locationId, kind: 'waste', note: reason, byName: displayName(c.user), at: new Date().toISOString() }, quantity, from))
    return json({ ok: true as const, quantity: await stockLevel(ingredient.id, locationId) }, 201)
  }),
}

/**
 * /api/stock/counts: `{ locationId, note?, lines: [{ ingredientId, counted }] }`. Sets each counted ingredient's
 * stock to what was found: missing stock comes off the batch that expires first, extra stock is added without one.
 */
export const counts = {
  POST: route(async (c) => {
    const body = await jsonBody(c.req)
    const locationId = requiredString(body.locationId, 'Location', 100)
    const note = optionalString(body.note, 'Note', 300)
    if (!Array.isArray(body.lines) || body.lines.length === 0) throw new HttpError(400, 'Count at least one ingredient.')
    if (body.lines.length > 500) throw new HttpError(400, 'Count at most 500 ingredients at once.')

    const lines = body.lines.map((line: unknown) => {
      const item = (line ?? {}) as Record<string, unknown>
      return {
        ingredientId: requiredString(item.ingredientId, 'Ingredient', 100),
        counted: round(requiredNumber(item.counted, 'Counted quantity', { min: 0, max: MAX_QUANTITY })),
      }
    })
    const known = new Set(
      (await db.execute('SELECT id FROM ingredients WHERE archived_at IS NULL')).rows.map((row) => String(row.id)),
    )
    if (lines.some((line) => !known.has(line.ingredientId))) throw new HttpError(400, 'One of the ingredients no longer exists.')
    if (new Set(lines.map((line) => line.ingredientId)).size !== lines.length) throw new HttpError(400, 'Each ingredient can be counted once.')

    const countId = crypto.randomUUID()
    const byName = displayName(c.user)
    const at = new Date().toISOString()
    const statements: Statement[] = [
      { sql: 'INSERT INTO counts (id, location_id, note, counted_by_name, created_at) VALUES (?, ?, ?, ?, ?)', args: [countId, locationId, note, byName, at] },
    ]
    let changed = 0
    for (const line of lines) {
      const expected = await stockLevel(line.ingredientId, locationId)
      statements.push({ sql: 'INSERT INTO count_lines (count_id, ingredient_id, expected, counted) VALUES (?, ?, ?, ?)', args: [countId, line.ingredientId, expected, line.counted] })
      const difference = round(line.counted - expected)
      if (difference === 0) continue
      changed++
      const movement = { ingredientId: line.ingredientId, locationId, kind: 'count' as const, refId: countId, note, byName, at }
      statements.push(...(difference < 0 ? take(movement, -difference, await openBatches(line.ingredientId, locationId)) : give(movement, difference, null)))
    }
    await db.batch(statements)
    return json({ ok: true as const, counted: lines.length, changed }, 201)
  }),
}

const KINDS: MovementKind[] = ['sale', 'sale_reversed', 'received', 'waste', 'count']
const PAGE_SIZE = 20

/** /api/movements?locationId=&kind=&from=&to=&page=: changes to stock, newest first, 20 a page. */
export const movements = {
  GET: route(async (c) => {
    const locationId = optionalString(c.query.get('locationId'), 'Location', 100)
    const kind = c.query.get('kind') ? oneOf(c.query.get('kind'), 'Type', KINDS) : null
    const from = day(c.query.get('from'), 'From')
    const to = day(c.query.get('to'), 'To')
    const page = Math.max(1, Math.round(requiredNumber(c.query.get('page') ?? 1, 'Page', { min: 1, max: 10_000 })))

    // from and to are the browser's days; created_at is UTC, so the browser sends its offset to compare instants.
    const offset = Math.round(requiredNumber(c.query.get('offsetMinutes') ?? 0, 'Offset', { min: -900, max: 900 }))
    const start = new Date(Date.parse(`${from}T00:00:00Z`) + offset * 60_000).toISOString()
    const end = new Date(Date.parse(`${addDays(to, 1)}T00:00:00Z`) + offset * 60_000).toISOString()

    const where = ['m.created_at >= ?', 'm.created_at < ?']
    const args: (string | number)[] = [start, end]
    if (locationId) {
      where.push('m.location_id = ?')
      args.push(locationId)
    }
    if (kind) {
      where.push('m.kind = ?')
      args.push(kind)
    }
    const clause = where.join(' AND ')
    const [total, result] = await Promise.all([
      db.execute({ sql: `SELECT count(*) AS total FROM movements m WHERE ${clause}`, args }),
      db.execute({
        sql: `SELECT m.*, i.name AS ingredient_name, i.unit FROM movements m JOIN ingredients i ON i.id = m.ingredient_id
              WHERE ${clause} ORDER BY m.created_at DESC, m.id LIMIT ? OFFSET ?`,
        args: [...args, PAGE_SIZE, (page - 1) * PAGE_SIZE],
      }),
    ])

    const rows: Movement[] = result.rows.map((row) => ({
      id: String(row.id),
      ingredientId: String(row.ingredient_id),
      ingredientName: String(row.ingredient_name),
      unit: String(row.unit),
      locationId: String(row.location_id),
      quantity: Number(row.quantity),
      kind: String(row.kind) as MovementKind,
      refId: row.ref_id == null ? null : String(row.ref_id),
      note: row.note == null ? null : String(row.note),
      byName: String(row.by_name),
      createdAt: String(row.created_at),
    }))
    return json({ rows, total: Number(total.rows[0]?.total ?? 0), pageSize: PAGE_SIZE })
  }),
}

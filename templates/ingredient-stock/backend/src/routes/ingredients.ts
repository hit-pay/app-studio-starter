import { HttpError, json, route, type Json } from '../lib/app.ts'
import { db } from '../lib/db.ts'
import { findIngredient, MANAGE, round, UNITS, type Ingredient } from '../lib/stock.ts'
import { jsonBody, oneOf, requiredNumber, requiredString } from '../lib/validate.ts'

type Row = Record<string, unknown>

function toIngredient(row: Row): Ingredient {
  return {
    id: String(row.id),
    name: String(row.name),
    unit: String(row.unit),
    minQuantity: Number(row.min_quantity),
    shelfLifeDays: row.shelf_life_days == null ? null : Number(row.shelf_life_days),
    recipeCount: Number(row.recipe_count ?? 0),
  }
}

const SELECT = `SELECT i.*, (SELECT count(DISTINCT r.product_id || ':' || coalesce(r.variation_id, '')) FROM recipe_lines r WHERE r.ingredient_id = i.id) AS recipe_count
                FROM ingredients i`

async function ingredient(id: string): Promise<Ingredient> {
  const result = await db.execute({ sql: `${SELECT} WHERE i.id = ? AND i.archived_at IS NULL`, args: [id] })
  const row = result.rows[0] as Row | undefined
  if (!row) throw new HttpError(404, 'Ingredient not found.')
  return toIngredient(row)
}

async function readInput(req: Request, exceptId: string | null) {
  const body = await jsonBody(req)
  const name = requiredString(body.name, 'Name', 80)
  const shelfLife = body.shelfLifeDays === null || body.shelfLifeDays === undefined || body.shelfLifeDays === '' ? null : Math.round(requiredNumber(body.shelfLifeDays, 'Shelf life', { min: 1, max: 3650 }))

  const clash = await db.execute({
    sql: `SELECT id FROM ingredients WHERE lower(name) = lower(?) AND archived_at IS NULL${exceptId ? ' AND id != ?' : ''} LIMIT 1`,
    args: exceptId ? [name, exceptId] : [name],
  })
  if (clash.rows.length > 0) throw new HttpError(409, `There is already an ingredient called ${name}.`)

  return {
    name,
    unit: oneOf(body.unit, 'Unit', UNITS),
    minQuantity: round(requiredNumber(body.minQuantity ?? 0, 'Low stock level', { min: 0, max: 1_000_000 })),
    shelfLifeDays: shelfLife,
  }
}

/** /api/ingredients: every ingredient, and adding one (managers). */
export const ingredients = {
  GET: route(async () => {
    const result = await db.execute(`${SELECT} WHERE i.archived_at IS NULL ORDER BY lower(i.name)`)
    return json(result.rows.map((row) => toIngredient(row as Row)))
  }),

  POST: route(
    async (c) => {
      const input = await readInput(c.req, null)
      const id = crypto.randomUUID()
      const now = new Date().toISOString()
      await db.execute({
        sql: 'INSERT INTO ingredients (id, name, unit, min_quantity, shelf_life_days, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        args: [id, input.name, input.unit, input.minQuantity, input.shelfLifeDays, now, now],
      })
      return json(await ingredient(id), 201)
    },
    { permission: MANAGE },
  ),
}

/** /api/ingredients/:id: changing an ingredient, and removing it (managers). Its stock history stays. */
export const ingredientRoute = {
  PUT: route<'/api/ingredients/:id', Json<Ingredient>>(
    async (c) => {
      const current = await findIngredient(c.params.id)
      const input = await readInput(c.req, current.id)
      await db.execute({
        sql: 'UPDATE ingredients SET name = ?, unit = ?, min_quantity = ?, shelf_life_days = ?, updated_at = ? WHERE id = ?',
        args: [input.name, input.unit, input.minQuantity, input.shelfLifeDays, new Date().toISOString(), current.id],
      })
      return json(await ingredient(current.id))
    },
    { permission: MANAGE },
  ),

  DELETE: route<'/api/ingredients/:id', Json<{ ok: true }>>(
    async (c) => {
      const current = await findIngredient(c.params.id)
      // Recipes stop using it, so sales no longer take it; its movements stay in the history.
      await db.batch([
        { sql: 'DELETE FROM recipe_lines WHERE ingredient_id = ?', args: [current.id] },
        { sql: 'UPDATE ingredients SET archived_at = ? WHERE id = ?', args: [new Date().toISOString(), current.id] },
      ])
      return json({ ok: true as const })
    },
    { permission: MANAGE },
  ),
}

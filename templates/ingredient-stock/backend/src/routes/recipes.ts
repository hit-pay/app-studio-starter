import { HttpError, json, route, type Json } from '../lib/app.ts'
import { db, type Statement } from '../lib/db.ts'
import { IntegrationError, nangoRequest } from '../lib/integrations.ts'
import { integrationReady, MANAGE, round } from '../lib/stock.ts'
import { jsonBody, optionalString, requiredNumber, requiredString } from '../lib/validate.ts'

// Recipes: how much of each ingredient one unit of a HitPay product uses. Products come from HitPay through the
// integration (`/v1/products`); recipes are this app's own.

type HitPayVariation = {
  id: string
  stock_keeping_unit?: string | null
  variation_value_1?: string | null
  variation_value_2?: string | null
  variation_value_3?: string | null
}

type HitPayProduct = {
  id: string
  name: string
  status?: string
  has_variations?: boolean
  variations?: HitPayVariation[] | null
}

type ProductPage = { data: HitPayProduct[]; meta?: { current_page?: number; last_page?: number; total?: number } }

export type Variation = { id: string; label: string }

export type Product = {
  id: string
  name: string
  status: string | null
  variations: Variation[]
  /** Variation ids with their own recipe, and null for the product's recipe for every variation. */
  recipes: (string | null)[]
}

export type RecipeLine = { ingredientId: string; ingredientName: string; unit: string; quantity: number }

export type Recipe = { productId: string; variationId: string | null; lines: RecipeLine[] }

const PAGE_SIZE = 20

function variationLabel(variation: HitPayVariation): string {
  const values = [variation.variation_value_1, variation.variation_value_2, variation.variation_value_3].filter((value): value is string => Boolean(value?.trim()))
  return values.join(' / ') || variation.stock_keeping_unit || 'Variation'
}

/** /api/products?page=&search=: the business's HitPay products, 20 a page, with which have recipes (managers). */
export const products = {
  GET: route(
    async (c) => {
      if (!(await integrationReady(c.host, 'hitpay'))) return json({ status: 'waiting' as const })
      const page = Math.round(requiredNumber(c.query.get('page') ?? 1, 'Page', { min: 1, max: 10_000 }))
      const search = optionalString(c.query.get('search'), 'Search', 100)

      let response
      try {
        response = await nangoRequest<ProductPage>(c.host, {
          integration: 'hitpay',
          path: '/v1/products',
          query: { page, per_page: PAGE_SIZE, ...(search ? { keywords: search } : {}) },
        })
      } catch (error) {
        if (error instanceof IntegrationError) throw new HttpError(502, `HitPay: ${error.message}`)
        throw error
      }
      if (!response) return json({ status: 'waiting' as const })

      const items = response.body.data ?? []
      const ids = items.map((item) => item.id)
      const withRecipes = new Map<string, (string | null)[]>()
      if (ids.length > 0) {
        const result = await db.execute({
          sql: `SELECT DISTINCT product_id, variation_id FROM recipe_lines WHERE product_id IN (${ids.map(() => '?').join(', ')})`,
          args: ids,
        })
        for (const row of result.rows) {
          const list = withRecipes.get(String(row.product_id)) ?? []
          list.push(row.variation_id == null ? null : String(row.variation_id))
          withRecipes.set(String(row.product_id), list)
        }
      }

      const list: Product[] = items.map((item) => ({
        id: item.id,
        name: item.name,
        status: item.status ?? null,
        variations: (item.variations ?? []).map((variation) => ({ id: variation.id, label: variationLabel(variation) })),
        recipes: withRecipes.get(item.id) ?? [],
      }))
      const meta = response.body.meta ?? {}
      return json({ status: 'ready' as const, products: list, page: meta.current_page ?? page, total: meta.total ?? list.length, pageSize: PAGE_SIZE })
    },
    { permission: MANAGE },
  ),
}

async function recipeLines(productId: string): Promise<Recipe[]> {
  const result = await db.execute({
    sql: `SELECT r.variation_id, r.ingredient_id, r.quantity, i.name, i.unit FROM recipe_lines r JOIN ingredients i ON i.id = r.ingredient_id
          WHERE r.product_id = ? AND i.archived_at IS NULL ORDER BY lower(i.name)`,
    args: [productId],
  })
  const recipes = new Map<string, Recipe>()
  for (const row of result.rows) {
    const variationId = row.variation_id == null ? null : String(row.variation_id)
    const key = variationId ?? ''
    const recipe = recipes.get(key) ?? { productId, variationId, lines: [] }
    recipe.lines.push({ ingredientId: String(row.ingredient_id), ingredientName: String(row.name), unit: String(row.unit), quantity: Number(row.quantity) })
    recipes.set(key, recipe)
  }
  return [...recipes.values()]
}

/** /api/recipes/:productId: a product's recipes, and replacing one of them (managers). */
export const recipe = {
  GET: route<'/api/recipes/:productId', Json<Recipe[]>>(async (c) => json(await recipeLines(c.params.productId)), { permission: MANAGE }),

  /** `{ productName, variationId: string | null, lines: [{ ingredientId, quantity }] }`. No lines removes the recipe. */
  PUT: route<'/api/recipes/:productId', Json<Recipe[]>>(
    async (c) => {
      const productId = requiredString(c.params.productId, 'Product', 100)
      const body = await jsonBody(c.req)
      const productName = requiredString(body.productName, 'Product name', 200)
      const variationId = optionalString(body.variationId, 'Variation', 100)
      if (!Array.isArray(body.lines)) throw new HttpError(400, 'Lines must be a list.')
      if (body.lines.length > 50) throw new HttpError(400, 'A recipe has at most 50 ingredients.')

      const lines = body.lines.map((line: unknown) => {
        const item = (line ?? {}) as Record<string, unknown>
        return {
          ingredientId: requiredString(item.ingredientId, 'Ingredient', 100),
          quantity: round(requiredNumber(item.quantity, 'Quantity', { min: 0.001, max: 100_000 })),
        }
      })
      if (new Set(lines.map((line) => line.ingredientId)).size !== lines.length) throw new HttpError(400, 'Each ingredient can be in a recipe once.')
      if (lines.length > 0) {
        const known = await db.execute({
          sql: `SELECT id FROM ingredients WHERE archived_at IS NULL AND id IN (${lines.map(() => '?').join(', ')})`,
          args: lines.map((line) => line.ingredientId),
        })
        if (known.rows.length !== lines.length) throw new HttpError(400, 'One of the ingredients no longer exists.')
      }

      const now = new Date().toISOString()
      const statements: Statement[] = [
        {
          sql: `DELETE FROM recipe_lines WHERE product_id = ? AND ${variationId ? 'variation_id = ?' : 'variation_id IS NULL'}`,
          args: variationId ? [productId, variationId] : [productId],
        },
        ...lines.map((line) => ({
          sql: 'INSERT INTO recipe_lines (id, product_id, variation_id, product_name, ingredient_id, quantity, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
          args: [crypto.randomUUID(), productId, variationId, productName, line.ingredientId, line.quantity, now],
        })),
      ]
      await db.batch(statements)
      return json(await recipeLines(productId))
    },
    { permission: MANAGE },
  ),
}

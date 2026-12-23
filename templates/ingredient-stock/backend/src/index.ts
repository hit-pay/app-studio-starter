import { notFound } from './lib/app.ts'
import { file, files } from './routes/files.ts'
import { ingredientRoute, ingredients } from './routes/ingredients.ts'
import { locations } from './routes/locations.ts'
import { me } from './routes/me.ts'
import { products, recipe } from './routes/recipes.ts'
import { roles } from './routes/roles.ts'
import { staff } from './routes/staff.ts'
import { batches, counts, movements, receive, stock, waste } from './routes/stock.ts'
import { settingsRoute, sync } from './routes/sync.ts'

// The app's API: Bun.serve routes, every path under /api. Add a resource as one file in src/routes that exports
// its handlers by method ({ GET, POST, … }, each made with route()), and map its path here. The frontend calls it
// through call() in frontend/src/lib/api.ts, typed from this map.
export const routes = {
  '/api/me': me,
  '/api/staff': staff,
  '/api/roles': roles,
  '/api/locations': locations,
  '/api/files': files,
  '/api/files/:id': file,
  '/api/ingredients': ingredients,
  '/api/ingredients/:id': ingredientRoute,
  '/api/stock': stock,
  '/api/stock/batches': batches,
  '/api/stock/receive': receive,
  '/api/stock/waste': waste,
  '/api/stock/counts': counts,
  '/api/movements': movements,
  '/api/products': products,
  '/api/recipes/:productId': recipe,
  '/api/sync': sync,
  '/api/settings': settingsRoute,
  '/api/*': notFound,
}

export type Api = typeof routes
export type { Json } from './lib/app.ts'
export type { Batch, Ingredient, Movement, MovementKind, Settings, StockRow, StockStatus } from './lib/stock.ts'
export type { Product, Recipe, RecipeLine, Variation } from './routes/recipes.ts'
export type { OrderLine, SyncResult } from './routes/sync.ts'

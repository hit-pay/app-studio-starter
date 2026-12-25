import { json, route } from '../lib/app.ts'

/** The business's places. */
export const locations = {
  GET: route(async (c) => json(await c.host.locations())),
}

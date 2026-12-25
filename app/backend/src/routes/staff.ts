import { json, route } from '../lib/app.ts'

/** Everyone who can open this app, to choose who does something. */
export const staff = {
  GET: route(async (c) => json(await c.host.staff())),
}

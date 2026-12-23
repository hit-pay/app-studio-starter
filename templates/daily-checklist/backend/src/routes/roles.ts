import { json, route } from '../lib/app.ts'
import type { Role } from '../lib/types.ts'

/** Every role a staff member of the business can have. */
export const roles = {
  GET: route(async (c) => {
    const { roles } = await c.host.get<{ roles: Role[] }>('/roles')
    return json(roles)
  }),
}

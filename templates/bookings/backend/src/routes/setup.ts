import { HttpError, json, route, type Json } from '../lib/app.ts'
import { SETUP, type Customer, type Member, type Service } from '../lib/bookings.ts'
import { db, type Statement, type Value } from '../lib/db.ts'
import { jsonBody, optionalString, requiredNumber, requiredString } from '../lib/validate.ts'

// What can be booked, with whom, and for which customer.

async function service(req: Request): Promise<Value[]> {
  const body = await jsonBody(req)
  const minutes = requiredNumber(body.minutes, 'Minutes', { min: 5, max: 1440 })
  const color = requiredString(body.color, 'Color', 7)
  if (!Number.isInteger(minutes)) throw new HttpError(400, 'Minutes must be a whole number.')
  if (!/^#[0-9a-f]{6}$/i.test(color)) throw new HttpError(400, 'Choose a color.')

  return [requiredString(body.name, 'Name', 120), minutes, optionalString(body.price, 'Price', 40), color, body.active !== false]
}

async function member(req: Request): Promise<Value[]> {
  const body = await jsonBody(req)
  const days = Array.isArray(body.days) ? [...new Set(body.days)].filter((day) => Number.isInteger(day) && day >= 0 && day <= 6).sort() : []
  const [opens, closes] = [requiredString(body.opens, 'From', 5), requiredString(body.closes, 'Until', 5)]
  if (days.length === 0) throw new HttpError(400, 'Choose at least one day.')
  if (![opens, closes].every((time) => /^([01]\d|2[0-3]):[0-5]\d$/.test(time)) || opens >= closes) throw new HttpError(400, 'The end must be after the start.')

  const timeZone = requiredString(body.timeZone, 'Time zone', 60)
  if (!Intl.supportedValuesOf('timeZone').includes(timeZone) && timeZone !== 'UTC') throw new HttpError(400, 'Choose a time zone.')

  return [requiredString(body.name, 'Name', 120), days.join(','), opens, closes, timeZone, body.active !== false]
}

async function change(statement: Statement): Promise<Json<{ ok: true }>> {
  if ((await db.execute(statement)).changed === 0) throw new HttpError(404, 'This does not exist.')

  return json({ ok: true })
}

export const services = {
  GET: route<string, Json<Service[]>>(async () => {
    const { rows } = await db.execute('SELECT * FROM services ORDER BY active DESC, name')

    return json(rows.map((row) => ({
      id: String(row.id), name: String(row.name), minutes: Number(row.minutes), price: row.price === null ? null : String(row.price), color: String(row.color), active: row.active === 1,
    })))
  }),
  POST: route(async (c) => change({ sql: 'INSERT INTO services (id, name, minutes, price, color, active) VALUES (?, ?, ?, ?, ?, ?)', args: [crypto.randomUUID(), ...(await service(c.req))] }), { permission: SETUP }),
}

export const oneService = {
  PUT: route<'/api/services/:id', Json<{ ok: true }>>(async (c) => change({ sql: 'UPDATE services SET name = ?, minutes = ?, price = ?, color = ?, active = ? WHERE id = ?', args: [...(await service(c.req)), c.params.id] }), { permission: SETUP }),
}

export const team = {
  GET: route<string, Json<Member[]>>(async () => {
    const { rows } = await db.execute('SELECT * FROM team ORDER BY active DESC, name')

    return json(rows.map((row) => ({
      id: String(row.id), name: String(row.name), days: String(row.days).split(',').map(Number), opens: String(row.opens), closes: String(row.closes), timeZone: row.time_zone === null ? null : String(row.time_zone), active: row.active === 1,
    })))
  }),
  POST: route(async (c) => change({ sql: 'INSERT INTO team (id, name, days, opens, closes, time_zone, active) VALUES (?, ?, ?, ?, ?, ?, ?)', args: [crypto.randomUUID(), ...(await member(c.req))] }), { permission: SETUP }),
}

export const oneMember = {
  PUT: route<'/api/team/:id', Json<{ ok: true }>>(async (c) => change({ sql: 'UPDATE team SET name = ?, days = ?, opens = ?, closes = ?, time_zone = ?, active = ? WHERE id = ?', args: [...(await member(c.req)), c.params.id] }), { permission: SETUP }),
}

/** /api/customers: those of HitPay, to choose from. None while the app may not read them. */
export const customers = {
  GET: route<string, Json<Customer[]>>(async (c) => {
    if (!(await c.host.ready('hitpay'))) return json([])
    const { data = [] } = await c.host
      .request<{ data?: { id: string; name?: string | null; email?: string | null; phone_number?: string | null }[] }>('hitpay', { path: '/v1/customers', query: { per_page: 100 } })
      .catch((error) => {
        // A booking can be made without them.
        console.error(error)

        return { data: [] }
      })

    return json(data.map((one) => ({ id: one.id, name: one.name || one.email || one.phone_number || 'No name', contact: one.phone_number || one.email || null })))
  }),
}

import { HttpError, json, route, type Json } from '../lib/app.ts'
import { STATUSES, type Booking, type BookingStatus } from '../lib/bookings.ts'
import { db, type Row } from '../lib/db.ts'
import { jsonBody, oneOf, optionalString, requiredString } from '../lib/validate.ts'

const LIST = `SELECT b.*, s.name AS service, s.color, t.name AS member FROM bookings b
  JOIN services s ON s.id = b.service_id JOIN team t ON t.id = b.member_id`
/** Someone cannot do two things at once. Times are all UTC in the same form, so text compares as time. */
export const FREE = `NOT EXISTS (SELECT 1 FROM bookings o WHERE o.member_id = ? AND o.id <> ? AND o.status <> 'cancelled' AND o.starts_at < ? AND o.ends_at > ?)`

const taken = () => new HttpError(409, 'This person already has a booking at that time.')

function toBooking(row: Row): Booking {
  const text = (value: unknown) => (value === null ? null : String(value))

  return {
    id: String(row.id), serviceId: String(row.service_id), service: String(row.service), color: String(row.color), memberId: String(row.member_id), member: String(row.member),
    customerId: text(row.customer_id), customerName: String(row.customer_name), contact: text(row.contact), note: text(row.note),
    startsAt: String(row.starts_at), endsAt: String(row.ends_at), status: row.status as BookingStatus, createdBy: String(row.created_by),
  }
}

async function find(id: string): Promise<Booking> {
  const { rows } = await db.execute({ sql: `${LIST} WHERE b.id = ?`, args: [id] })
  if (!rows[0]) throw new HttpError(404, 'This booking does not exist.')

  return toBooking(rows[0])
}

function moment(value: unknown, field: string): string {
  const text = requiredString(value, field, 40)
  if (Number.isNaN(Date.parse(text))) throw new HttpError(400, `${field} is not a date.`)

  return new Date(text).toISOString()
}

async function input(req: Request) {
  const body = await jsonBody(req)
  const serviceId = requiredString(body.serviceId, 'Service', 60)
  const memberId = requiredString(body.memberId, 'With', 60)
  const [service, member] = await db.batch([
    { sql: 'SELECT minutes FROM services WHERE id = ?', args: [serviceId] },
    { sql: 'SELECT 1 FROM team WHERE id = ?', args: [memberId] },
  ])
  if (!service!.rows[0] || !member!.rows[0]) throw new HttpError(400, 'Choose a service and a person.')
  const startsAt = moment(body.startsAt, 'When')

  return {
    serviceId, memberId, startsAt,
    endsAt: new Date(Date.parse(startsAt) + Number(service!.rows[0].minutes) * 60_000).toISOString(),
    customerId: optionalString(body.customerId, 'Customer', 60),
    customerName: requiredString(body.customerName, 'Name', 120),
    contact: optionalString(body.contact, 'Email or phone', 200),
    note: optionalString(body.note, 'Note', 1000),
  }
}

/** /api/bookings?from=&to=: what happens in that time. Without them, the latest. */
export const bookings = {
  GET: route<string, Json<Booking[]>>(async (c) => {
    const [from, to] = [c.query.get('from'), c.query.get('to')]
    const { rows } = await db.execute(
      from && to
        ? { sql: `${LIST} WHERE b.starts_at < ? AND b.ends_at > ? ORDER BY b.starts_at LIMIT 2000`, args: [moment(to, 'To'), moment(from, 'From')] }
        : `${LIST} ORDER BY b.starts_at DESC LIMIT 2000`,
    )

    return json(rows.map(toBooking))
  }),

  POST: route<string, Json<Booking>>(async (c) => {
    const [one, id] = [await input(c.req), crypto.randomUUID()]
    const { changed } = await db.execute({
      sql: `INSERT INTO bookings (id, service_id, member_id, customer_id, customer_name, contact, note, starts_at, ends_at, created_by, created_at)
            SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${FREE}`,
      args: [
        id, one.serviceId, one.memberId, one.customerId, one.customerName, one.contact, one.note, one.startsAt, one.endsAt, c.user.name ?? c.user.email, new Date().toISOString(),
        one.memberId, id, one.endsAt, one.startsAt,
      ],
    })
    if (changed === 0) throw taken()

    return json(await find(id), 201)
  }),
}

/** /api/bookings/:id: change it, or with `{ status }` only its state. */
export const booking = {
  GET: route<'/api/bookings/:id', Json<Booking>>(async (c) => json(await find(c.params.id))),

  PUT: route<'/api/bookings/:id', Json<Booking>>(async (c) => {
    const one = await input(c.req)
    const { id } = await find(c.params.id)
    const { changed } = await db.execute({
      sql: `UPDATE bookings SET service_id = ?, member_id = ?, customer_id = ?, customer_name = ?, contact = ?, note = ?, starts_at = ?, ends_at = ?
            WHERE id = ? AND (status = 'cancelled' OR ${FREE})`,
      args: [one.serviceId, one.memberId, one.customerId, one.customerName, one.contact, one.note, one.startsAt, one.endsAt, id, one.memberId, id, one.endsAt, one.startsAt],
    })
    if (changed === 0) throw taken()

    return json(await find(id))
  }),

  // A cancelled booking left its time to others, so taking it back asks again.
  PATCH: route<'/api/bookings/:id', Json<Booking>>(async (c) => {
    const status = oneOf((await jsonBody(c.req)).status, 'State', STATUSES)
    const { id, memberId, startsAt, endsAt } = await find(c.params.id)
    const { changed } = await db.execute({
      sql: `UPDATE bookings SET status = ? WHERE id = ? AND (? = 'cancelled' OR status <> 'cancelled' OR ${FREE})`,
      args: [status, id, status, memberId, id, endsAt, startsAt],
    })
    if (changed === 0) throw taken()

    return json(await find(id))
  }),
}

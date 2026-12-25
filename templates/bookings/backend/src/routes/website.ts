import { HttpError, json, publicRoute } from '../lib/app.ts'
import { db, type Value } from '../lib/db.ts'
import { jsonBody, optionalString, requiredString } from '../lib/validate.ts'
import { FREE } from './bookings.ts'

// What a website of the business may ask, without a sign-in, once an admin opened it in Studio. It says which times are
// free and never who booked the others.

const MINUTE = 60_000
/** Nobody can book what starts sooner, or is further away. */
const SOONEST = 60 * MINUTE
const LATEST = 90 * 24 * 60 * MINUTE
/** Of one email or phone number, still to come. */
const MOST_AT_ONCE = 5

type Slot = { startsAt: string; endsAt: string; label: string; members: string[] }

/** The moment when a clock in this time zone shows this. */
function momentOf(date: string, time: string, timeZone: string): number {
  const wanted = Date.parse(`${date}T${time}:00Z`)
  const shown = (at: number) => {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((part) => [part.type, part.value]),
    )

    return Date.parse(`${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:00Z`)
  }
  const first = wanted - (shown(wanted) - wanted)

  // Again, for a day on which the clock changes.
  return first - (shown(first) - wanted)
}

/** What is free that day, and with whom. */
async function free(serviceId: string, date: string): Promise<Slot[]> {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) throw new HttpError(400, 'Choose a date.')
  const day = Date.parse(date)
  const near = (days: number) => new Date(day + days * 24 * 60 * MINUTE).toISOString()
  const [service, team, booked] = await db.batch([
    { sql: 'SELECT minutes FROM services WHERE id = ? AND active = 1', args: [serviceId] },
    { sql: 'SELECT id, days, opens, closes, time_zone FROM team WHERE active = 1 AND time_zone IS NOT NULL ORDER BY name' },
    { sql: `SELECT member_id, starts_at, ends_at FROM bookings WHERE status <> 'cancelled' AND starts_at < ? AND ends_at > ?`, args: [near(3), near(-2)] },
  ])
  if (!service!.rows[0]) throw new HttpError(400, 'Choose a service.')
  const length = Number(service!.rows[0].minutes) * MINUTE
  const step = Math.min(length, 30 * MINUTE)
  const [from, until] = [Date.now() + SOONEST, Date.now() + LATEST]
  const slots = new Map<number, Slot>()

  for (const one of team!.rows) {
    if (!String(one.days).split(',').includes(String(new Date(day).getUTCDay()))) continue
    const timeZone = String(one.time_zone)
    const closes = momentOf(date, String(one.closes), timeZone)
    const theirs = booked!.rows.filter((row) => row.member_id === one.id).map((row) => [Date.parse(String(row.starts_at)), Date.parse(String(row.ends_at))] as const)

    for (let at = momentOf(date, String(one.opens), timeZone); at + length <= closes; at += step) {
      if (at < from || at > until || theirs.some(([starts, ends]) => starts < at + length && ends > at)) continue
      const slot = slots.get(at) ?? {
        startsAt: new Date(at).toISOString(), endsAt: new Date(at + length).toISOString(), members: [],
        label: new Intl.DateTimeFormat('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' }).format(at),
      }
      slot.members.push(String(one.id))
      slots.set(at, slot)
    }
  }

  return [...slots.entries()].sort(([a], [b]) => a - b).map(([, slot]) => slot)
}

/** What can be booked: for a list, and for a choice in a form. */
export const websiteServices = {
  GET: publicRoute(async () => {
    const { rows } = await db.execute('SELECT id, name, minutes, price FROM services WHERE active = 1 ORDER BY name')

    return json({ data: rows.map((row) => ({ value: row.id, label: row.name, time: `${row.minutes} min`, price: row.price })) })
  }),
}

/** /api/public/times?service=&date= */
export const websiteTimes = {
  GET: publicRoute(async (c) => {
    const [service, date] = [c.query.get('service'), c.query.get('date')]
    if (!service || !date) return json({ data: [] })

    return json({ data: (await free(service, date)).map((slot) => ({ value: slot.startsAt, label: slot.label })) })
  }),
}

export const websiteBookings = {
  POST: publicRoute(async (c) => {
    const body = await jsonBody(c.req)
    const service = requiredString(body.service, 'Service', 60)
    const time = requiredString(body.time, 'Time', 40)
    const name = requiredString(body.name, 'Name', 120)
    const contact = requiredString(body.contact, 'Email or phone', 200).toLowerCase()
    const note = optionalString(body.note, 'Note', 1000)
    const slot = (await free(service, requiredString(body.date, 'Date', 10))).find((one) => one.startsAt === time)

    // Whoever is free first. Someone else may take the same time in this second, so the database decides.
    for (const member of slot?.members ?? []) {
      const id = crypto.randomUUID()
      const args: Value[] = [id, service, member, name, contact, note, slot!.startsAt, slot!.endsAt, new Date().toISOString()]
      const { changed } = await db.execute({
        sql: `INSERT INTO bookings (id, service_id, member_id, customer_name, contact, note, starts_at, ends_at, created_by, created_at)
              SELECT ?, ?, ?, ?, ?, ?, ?, ?, 'Website', ? WHERE ${FREE}
              AND (SELECT count(*) FROM bookings WHERE contact = ? AND status = 'booked' AND starts_at > ?) < ${MOST_AT_ONCE}`,
        args: [...args, member, id, slot!.endsAt, slot!.startsAt, contact, new Date().toISOString()],
      })
      if (changed > 0) return json({ ok: true }, 201)
    }

    const { rows } = await db.execute({ sql: `SELECT count(*) AS n FROM bookings WHERE contact = ? AND status = 'booked' AND starts_at > ?`, args: [contact, new Date().toISOString()] })
    if (Number(rows[0]?.n) >= MOST_AT_ONCE) throw new HttpError(409, 'You already have several bookings. Contact us for more.')
    throw new HttpError(409, 'This time was just taken. Choose another one.')
  }),
}

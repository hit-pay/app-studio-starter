import { HttpError, json, route } from '../lib/app.ts'
import { db, type Statement } from '../lib/db.ts'
import { IntegrationError, nangoRequest } from '../lib/integrations.ts'
import { normalizeAddress } from '../lib/inbox.ts'
import { integrationReady, MANAGE } from '../lib/settings.ts'
import { jsonBody, oneOf, optionalString, requiredNumber, requiredString } from '../lib/validate.ts'

// Contacts are who campaigns go to: the business's HitPay customers, imported page by page, and addresses added by
// hand. Only managers see and change them. A contact who unsubscribed stays on the list as unsubscribed, so a later
// import never emails them again.

export type ContactSource = 'hitpay' | 'manual'

export type Contact = {
  email: string
  name: string | null
  source: ContactSource
  subscribed: boolean
  unsubscribedAt: string | null
  createdAt: string
}

export type ImportResult = { status: 'waiting' } | { status: 'ready'; more: boolean; nextPage?: number; imported: number; withoutEmail: number }

const PAGE_SIZE = 50
const IMPORT_PER_PAGE = 50

type Row = Record<string, unknown>

function contactOf(row: Row): Contact {
  return {
    email: String(row.email),
    name: row.name == null ? null : String(row.name),
    source: String(row.source) as ContactSource,
    subscribed: row.unsubscribed_at == null,
    unsubscribedAt: row.unsubscribed_at == null ? null : String(row.unsubscribed_at),
    createdAt: String(row.created_at),
  }
}

async function findContact(email: string): Promise<Contact> {
  const result = await db.execute({ sql: 'SELECT * FROM contacts WHERE email = ?', args: [email.toLowerCase()] })
  const row = result.rows[0] as Row | undefined
  if (!row) throw new HttpError(404, 'Contact not found.')
  return contactOf(row)
}

/** /api/contacts: the list with counts (managers), and one contact added by hand (POST). */
export const contacts = {
  GET: route(
    async (c) => {
      const filter = oneOf(c.query.get('filter') ?? 'all', 'Filter', ['all', 'subscribed', 'unsubscribed'] as const)
      const search = c.query.get('q')?.trim().toLowerCase() ?? ''
      const page = Math.max(1, Number(c.query.get('page') ?? '1') || 1)
      const where: string[] = []
      const args: (string | number)[] = []
      if (filter === 'subscribed') where.push('unsubscribed_at IS NULL')
      if (filter === 'unsubscribed') where.push('unsubscribed_at IS NOT NULL')
      if (search) {
        const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`
        where.push("(email LIKE ? ESCAPE '\\' OR lower(coalesce(name, '')) LIKE ? ESCAPE '\\')")
        args.push(like, like)
      }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''
      const [rows, total, counts] = await Promise.all([
        db.execute({ sql: `SELECT * FROM contacts ${clause} ORDER BY lower(coalesce(name, email)) LIMIT ? OFFSET ?`, args: [...args, PAGE_SIZE, (page - 1) * PAGE_SIZE] }),
        db.execute({ sql: `SELECT count(*) AS total FROM contacts ${clause}`, args }),
        db.execute('SELECT count(*) AS total, sum(unsubscribed_at IS NULL) AS subscribed FROM contacts'),
      ])
      const count = counts.rows[0] as Row | undefined
      return json({
        contacts: rows.rows.map((row) => contactOf(row as Row)),
        total: Number(total.rows[0]?.total ?? 0),
        pageSize: PAGE_SIZE,
        counts: { all: Number(count?.total ?? 0), subscribed: Number(count?.subscribed ?? 0) },
      })
    },
    { permission: MANAGE },
  ),

  POST: route(
    async (c) => {
      const body = await jsonBody(c.req)
      const email = normalizeAddress(requiredString(body.email, 'Email', 320))
      if (!email) throw new HttpError(400, 'Email must be an email address.')
      const name = optionalString(body.name, 'Name', 200)
      // An address that is already a contact keeps its name and subscription.
      await db.execute({
        sql: "INSERT INTO contacts (email, name, source, created_at) VALUES (?, ?, 'manual', ?) ON CONFLICT (email) DO NOTHING",
        args: [email, name, new Date().toISOString()],
      })
      return json(await findContact(email), 201)
    },
    { permission: MANAGE },
  ),
}

/** /api/contacts/:email: subscribes or unsubscribes a contact, or renames it (PATCH); removes it (DELETE). */
export const contact = {
  PATCH: route(
    async (c) => {
      const found = await findContact(decodeURIComponent(c.params.email))
      const body = await jsonBody(c.req)
      const statements: Statement[] = []
      if (body.subscribed !== undefined) {
        if (typeof body.subscribed !== 'boolean') throw new HttpError(400, 'Subscribed must be true or false.')
        statements.push({ sql: 'UPDATE contacts SET unsubscribed_at = ? WHERE email = ?', args: [body.subscribed ? null : new Date().toISOString(), found.email] })
      }
      if (body.name !== undefined) statements.push({ sql: 'UPDATE contacts SET name = ? WHERE email = ?', args: [optionalString(body.name, 'Name', 200), found.email] })
      if (statements.length === 0) throw new HttpError(400, 'Nothing to change.')
      await db.batch(statements)
      return json(await findContact(found.email))
    },
    { permission: MANAGE },
  ),

  DELETE: route(
    async (c) => {
      const found = await findContact(decodeURIComponent(c.params.email))
      await db.execute({ sql: 'DELETE FROM contacts WHERE email = ?', args: [found.email] })
      return new Response(null, { status: 204 })
    },
    { permission: MANAGE },
  ),
}

type HitPayCustomer = { id?: string | number; name?: string | null; email?: string | null }
type CustomerPage = { data?: HitPayCustomer[]; meta?: { current_page?: number; last_page?: number }; links?: { next?: string | null } } | HitPayCustomer[]

/**
 * /api/contacts/import: imports one page of HitPay customers as contacts. The page calls it with page 1, 2, … until
 * `more` is false. Existing contacts keep their name and whether they are subscribed.
 */
export const importContacts = {
  POST: route(
    async (c) => {
      if (!(await integrationReady(c.host, 'hitpay'))) return json<ImportResult>({ status: 'waiting' })
      const body = await jsonBody(c.req).catch(() => ({}) as Record<string, unknown>)
      const page = Math.round(requiredNumber(body.page ?? 1, 'Page', { min: 1, max: 10_000 }))

      let response
      try {
        response = await nangoRequest<CustomerPage>(c.host, { integration: 'hitpay', path: '/v1/customers', query: { page, per_page: IMPORT_PER_PAGE } })
      } catch (error) {
        if (error instanceof IntegrationError) throw new HttpError(502, `HitPay: ${error.message}`)
        throw error
      }
      if (!response) return json<ImportResult>({ status: 'waiting' })
      const reply = response.body
      const customers = Array.isArray(reply) ? reply : (reply.data ?? [])
      const meta = Array.isArray(reply) ? undefined : reply.meta
      const next = Array.isArray(reply) ? undefined : reply.links?.next
      const more =
        customers.length > 0 &&
        (meta?.current_page !== undefined && meta.last_page !== undefined ? meta.current_page < meta.last_page : next ? true : customers.length >= IMPORT_PER_PAGE)

      const at = new Date().toISOString()
      const rows = customers.flatMap((customer) => {
        const email = normalizeAddress(customer.email ?? '')
        return email ? [{ email, name: customer.name?.trim() || null, id: customer.id == null ? null : String(customer.id) }] : []
      })
      if (rows.length > 0) {
        await db.batch(
          rows.map((row) => ({
            sql: `INSERT INTO contacts (email, name, source, hitpay_customer_id, created_at) VALUES (?, ?, 'hitpay', ?, ?)
                  ON CONFLICT (email) DO UPDATE SET name = coalesce(contacts.name, excluded.name), hitpay_customer_id = coalesce(excluded.hitpay_customer_id, contacts.hitpay_customer_id)`,
            args: [row.email, row.name, row.id, at],
          })),
        )
      }
      return json<ImportResult>({ status: 'ready', more, imported: rows.length, withoutEmail: customers.length - rows.length, ...(more ? { nextPage: page + 1 } : {}) })
    },
    { permission: MANAGE },
  ),
}

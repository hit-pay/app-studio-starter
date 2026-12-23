import { HttpError, json, route } from '../lib/app.ts'
import { db } from '../lib/db.ts'
import { campaignFooter, personalize, withSignature } from '../lib/inbox.ts'
import { displayName, MANAGE, readSettings, requireSender } from '../lib/settings.ts'
import { jsonBody, requiredString } from '../lib/validate.ts'

// A campaign is one email to every subscribed contact. Sending queues one message per contact in a single statement;
// the gateway sends them in batches of 100 through Resend, personalizes each with the contact's name, and adds the
// unsubscribe footer and List-Unsubscribe header. Replying "unsubscribe" unsubscribes the contact.

export type CampaignStatus = 'draft' | 'sending' | 'sent'

export type CampaignStats = { queued: number; sent: number; delivered: number; read: number; failed: number }

export type Campaign = {
  id: string
  subject: string
  body: string
  status: CampaignStatus
  recipients: number
  createdByName: string
  createdAt: string
  updatedAt: string
  sentAt: string | null
  stats: CampaignStats
}

type Row = Record<string, unknown>

const EMPTY_STATS: CampaignStats = { queued: 0, sent: 0, delivered: 0, read: 0, failed: 0 }

/** Counts by how far each email got: a read email was delivered and sent too. */
async function statsOf(ids: string[]): Promise<Map<string, CampaignStats>> {
  const stats = new Map<string, CampaignStats>()
  if (ids.length === 0) return stats
  const result = await db.execute({
    sql: `SELECT campaign_id, status, count(*) AS total FROM messages WHERE campaign_id IN (${ids.map(() => '?').join(', ')}) GROUP BY campaign_id, status`,
    args: ids,
  })
  for (const row of result.rows) {
    const id = String(row.campaign_id)
    const entry = stats.get(id) ?? { ...EMPTY_STATS }
    const total = Number(row.total)
    const status = String(row.status)
    if (status === 'queued' || status === 'sending') entry.queued += total
    if (['sent', 'delivered', 'read'].includes(status)) entry.sent += total
    if (['delivered', 'read'].includes(status)) entry.delivered += total
    if (status === 'read') entry.read += total
    if (status === 'failed') entry.failed += total
    stats.set(id, entry)
  }
  return stats
}

function campaignOf(row: Row, stats: CampaignStats | undefined): Campaign {
  const counted = stats ?? { ...EMPTY_STATS }
  const stored = String(row.status) as CampaignStatus
  return {
    id: String(row.id),
    subject: String(row.subject),
    body: String(row.body),
    // A campaign is sending while any of its emails wait for the gateway.
    status: stored === 'draft' ? 'draft' : counted.queued > 0 ? 'sending' : 'sent',
    recipients: Number(row.recipients),
    createdByName: String(row.created_by_name),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    sentAt: row.sent_at == null ? null : String(row.sent_at),
    stats: counted,
  }
}

async function findCampaign(id: string): Promise<Campaign> {
  const result = await db.execute({ sql: 'SELECT * FROM campaigns WHERE id = ?', args: [id] })
  const row = result.rows[0] as Row | undefined
  if (!row) throw new HttpError(404, 'Campaign not found.')
  return campaignOf(row, (await statsOf([id])).get(id))
}

async function subscribedCount(): Promise<number> {
  const result = await db.execute('SELECT count(*) AS total FROM contacts WHERE unsubscribed_at IS NULL')
  return Number(result.rows[0]?.total ?? 0)
}

function readDraft(body: Record<string, unknown>): { subject: string; body: string } {
  return { subject: requiredString(body.subject, 'Subject', 200), body: requiredString(body.body, 'Message', 50_000) }
}

/** /api/campaigns: every campaign, newest first (managers); and a new draft (POST). */
export const campaigns = {
  GET: route(
    async () => {
      const result = await db.execute('SELECT * FROM campaigns ORDER BY created_at DESC LIMIT 200')
      const stats = await statsOf(result.rows.map((row) => String(row.id)))
      return json({ campaigns: result.rows.map((row) => campaignOf(row as Row, stats.get(String(row.id)))), subscribed: await subscribedCount() })
    },
    { permission: MANAGE },
  ),

  POST: route(
    async (c) => {
      const draft = readDraft(await jsonBody(c.req))
      const id = crypto.randomUUID()
      const at = new Date().toISOString()
      await db.execute({
        sql: "INSERT INTO campaigns (id, subject, body, status, created_by_name, created_at, updated_at) VALUES (?, ?, ?, 'draft', ?, ?, ?)",
        args: [id, draft.subject, draft.body, displayName(c.user), at, at],
      })
      return json(await findCampaign(id), 201)
    },
    { permission: MANAGE },
  ),
}

/** /api/campaigns/:id: one campaign and how many contacts it would go to; a draft's changes (PUT) or removal (DELETE). */
export const campaign = {
  GET: route(async (c) => json({ campaign: await findCampaign(c.params.id), subscribed: await subscribedCount() }), { permission: MANAGE }),

  PUT: route(
    async (c) => {
      const found = await findCampaign(c.params.id)
      if (found.status !== 'draft') throw new HttpError(409, 'A campaign that was sent cannot change.')
      const draft = readDraft(await jsonBody(c.req))
      await db.execute({
        sql: "UPDATE campaigns SET subject = ?, body = ?, updated_at = ? WHERE id = ? AND status = 'draft'",
        args: [draft.subject, draft.body, new Date().toISOString(), found.id],
      })
      return json(await findCampaign(found.id))
    },
    { permission: MANAGE },
  ),

  DELETE: route(
    async (c) => {
      const found = await findCampaign(c.params.id)
      if (found.status !== 'draft') throw new HttpError(409, 'Only a draft can be deleted.')
      await db.execute({ sql: "DELETE FROM campaigns WHERE id = ? AND status = 'draft'", args: [found.id] })
      return new Response(null, { status: 204 })
    },
    { permission: MANAGE },
  ),
}

/** /api/campaigns/:id/test: queues the campaign to the signed-in person only, to check it in a real inbox. */
export const testCampaign = {
  POST: route(
    async (c) => {
      const found = await findCampaign(c.params.id)
      const settings = await readSettings()
      requireSender(settings)
      const body = `${withSignature(personalize(found.body, c.user.name), settings.signature)}\n\n${campaignFooter(settings.fromName)}`
      await db.execute({
        sql: `INSERT INTO messages (id, channel, direction, author, author_name, recipient, recipient_name, subject, text_body, status, created_at)
              VALUES (?, 'email', 'out', 'staff', ?, ?, ?, ?, ?, 'queued', ?)`,
        args: [crypto.randomUUID(), displayName(c.user), c.user.email.toLowerCase(), c.user.name, `[Test] ${personalize(found.subject, c.user.name)}`, body, new Date().toISOString()],
      })
      return json({ sentTo: c.user.email })
    },
    { permission: MANAGE },
  ),
}

/** /api/campaigns/:id/send: queues the campaign for every subscribed contact, once. */
export const sendCampaign = {
  POST: route(
    async (c) => {
      const settings = await readSettings()
      requireSender(settings)
      const at = new Date().toISOString()
      // Claims the draft first, so two people pressing Send queue it once.
      const claimed = await db.execute({
        sql: "UPDATE campaigns SET status = 'sending', sent_at = ?, updated_at = ? WHERE id = ? AND status = 'draft' RETURNING id",
        args: [at, at, c.params.id],
      })
      if (!claimed.rows[0]) {
        await findCampaign(c.params.id)
        throw new HttpError(409, 'This campaign was already sent.')
      }
      await db.batch([
        {
          sql: `INSERT INTO messages (id, channel, direction, author, author_name, campaign_id, recipient, recipient_name, status, created_at)
                SELECT lower(hex(randomblob(16))), 'email', 'out', 'staff', ?, ?, email, name, 'queued', ? FROM contacts WHERE unsubscribed_at IS NULL`,
          args: [displayName(c.user), c.params.id, at],
        },
        { sql: "UPDATE campaigns SET recipients = (SELECT count(*) FROM messages WHERE campaign_id = ?) WHERE id = ?", args: [c.params.id, c.params.id] },
      ])
      return json(await findCampaign(c.params.id))
    },
    { permission: MANAGE },
  ),
}

import { HttpError, json, route } from '../lib/app.ts'
import { db, type Statement } from '../lib/db.ts'
import {
  canReply,
  CHANNELS,
  MAX_TEXT,
  normalizeAddress,
  parseMailbox,
  previewOf,
  replySubject,
  replyWindowEnds,
  threadKey,
  withSignature,
  type Author,
  type Channel,
  type ConversationStatus,
  type MessageStatus,
} from '../lib/inbox.ts'
import { displayName, readSetting, readSettings, requireSender } from '../lib/settings.ts'
import type { Staff } from '../lib/types.ts'
import { jsonBody, oneOf, optionalString, requiredString } from '../lib/validate.ts'

// Conversations come in through the gateway, which writes every customer message here. Staff replies are queued as
// messages with status 'queued'; the gateway sends them on their channel and updates their status.

export type Conversation = {
  id: string
  channel: Channel
  contactId: string
  contactName: string | null
  subject: string | null
  status: ConversationStatus
  assigneeId: string | null
  assigneeName: string | null
  unread: boolean
  botActive: boolean
  handoffReason: string | null
  summary: string | null
  preview: string | null
  messageCount: number
  lastMessageAt: string
  lastDirection: 'in' | 'out'
  lastInboundAt: string | null
  /** When a free reply stops being allowed on WhatsApp, Instagram and Messenger; null on channels without a limit. */
  replyWindowEndsAt: string | null
}

export type Attachment = { id: string; filename: string; contentType: string | null; size: number | null }

export type Message = {
  id: string
  channel: Channel
  direction: 'in' | 'out'
  author: Author
  authorName: string | null
  subject: string | null
  text: string | null
  /** Incoming emails' own HTML, shown in a sandboxed frame. */
  html: string | null
  attachments: Attachment[]
  status: MessageStatus
  error: string | null
  createdAt: string
  sentAt: string | null
}

export type ConversationFilter = 'open' | 'mine' | 'unassigned' | 'done' | 'all'

const PAGE_SIZE = 50

type Row = Record<string, unknown>

const text = (value: unknown) => (value == null ? null : String(value))

function conversationOf(row: Row): Conversation {
  const channel = String(row.channel) as Channel
  const lastInboundAt = text(row.last_inbound_at)
  return {
    id: String(row.id),
    channel,
    contactId: String(row.contact_id),
    contactName: text(row.contact_name),
    subject: text(row.subject),
    status: String(row.status) as ConversationStatus,
    assigneeId: text(row.assignee_id),
    assigneeName: text(row.assignee_name),
    unread: Number(row.unread) === 1,
    botActive: Number(row.bot_active) === 1,
    handoffReason: text(row.handoff_reason),
    summary: text(row.summary),
    preview: text(row.preview),
    messageCount: Number(row.message_count),
    lastMessageAt: String(row.last_message_at),
    lastDirection: String(row.last_direction) as 'in' | 'out',
    lastInboundAt,
    replyWindowEndsAt: replyWindowEnds(channel, lastInboundAt),
  }
}

export function messageOf(row: Row): Message {
  return {
    id: String(row.id),
    channel: String(row.channel) as Channel,
    direction: String(row.direction) as 'in' | 'out',
    author: String(row.author) as Author,
    authorName: text(row.author_name),
    subject: text(row.subject),
    text: text(row.text_body),
    html: text(row.html_body),
    attachments: JSON.parse(String(row.attachments ?? '[]')) as Attachment[],
    status: String(row.status) as MessageStatus,
    error: text(row.error),
    createdAt: String(row.created_at),
    sentAt: text(row.sent_at),
  }
}

export async function findConversation(id: string): Promise<Conversation> {
  const result = await db.execute({ sql: 'SELECT * FROM conversations WHERE id = ?', args: [id] })
  const row = result.rows[0] as Row | undefined
  if (!row) throw new HttpError(404, 'Conversation not found.')
  return conversationOf(row)
}

export async function conversationMessages(conversationId: string): Promise<Message[]> {
  const result = await db.execute({ sql: 'SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid', args: [conversationId] })
  return result.rows.map((row) => messageOf(row as Row))
}

/** A message for the gateway to send. */
function queued(message: { id: string; channel: Channel; conversationId: string; recipient: string; recipientName: string | null; subject: string | null; text: string; authorName: string; at: string }): Statement {
  return {
    sql: `INSERT INTO messages (id, channel, direction, author, author_name, conversation_id, recipient, recipient_name, subject, text_body, status, created_at)
          VALUES (?, ?, 'out', 'staff', ?, ?, ?, ?, ?, ?, 'queued', ?)`,
    args: [message.id, message.channel, message.authorName, message.conversationId, message.recipient, message.recipientName, message.subject, message.text, message.at],
  }
}

/** /api/conversations: the inbox (anyone), and a new email to a customer (POST). */
export const conversations = {
  GET: route(async (c) => {
    const filter = oneOf(c.query.get('filter') ?? 'open', 'Filter', ['open', 'mine', 'unassigned', 'done', 'all'] as const)
    const channel = c.query.get('channel') ? oneOf(c.query.get('channel'), 'Channel', CHANNELS) : null
    const search = c.query.get('q')?.trim().toLowerCase() ?? ''
    const page = Math.max(1, Number(c.query.get('page') ?? '1') || 1)

    const where: string[] = []
    const args: (string | number)[] = []
    if (filter === 'open') where.push("status = 'open'")
    if (filter === 'done') where.push("status = 'done'")
    if (filter === 'unassigned') where.push("status = 'open' AND assignee_id IS NULL")
    if (filter === 'mine') {
      where.push("status = 'open' AND assignee_id = ?")
      args.push(c.user.id)
    }
    if (channel) {
      where.push('channel = ?')
      args.push(channel)
    }
    if (search) {
      const like = `%${search.replace(/[\\%_]/g, '\\$&')}%`
      where.push(
        "(lower(contact_id) LIKE ? ESCAPE '\\' OR lower(coalesce(contact_name, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(subject, '')) LIKE ? ESCAPE '\\' OR lower(coalesce(preview, '')) LIKE ? ESCAPE '\\')",
      )
      args.push(like, like, like, like)
    }
    const clause = where.length ? `WHERE ${where.join(' AND ')}` : ''

    const [rows, total, counts] = await Promise.all([
      db.execute({ sql: `SELECT * FROM conversations ${clause} ORDER BY last_message_at DESC LIMIT ? OFFSET ?`, args: [...args, PAGE_SIZE, (page - 1) * PAGE_SIZE] }),
      db.execute({ sql: `SELECT count(*) AS total FROM conversations ${clause}`, args }),
      db.execute({
        sql: `SELECT sum(status = 'open') AS open, sum(status = 'open' AND assignee_id = ?) AS mine, sum(status = 'open' AND assignee_id IS NULL) AS unassigned,
                sum(status = 'open' AND unread = 1) AS unread, sum(status = 'open' AND bot_active = 0 AND handoff_reason IS NOT NULL AND assignee_id IS NULL) AS handed
              FROM conversations`,
        args: [c.user.id],
      }),
    ])
    const count = counts.rows[0] as Row | undefined
    return json({
      conversations: rows.rows.map((row) => conversationOf(row as Row)),
      total: Number(total.rows[0]?.total ?? 0),
      pageSize: PAGE_SIZE,
      counts: {
        open: Number(count?.open ?? 0),
        mine: Number(count?.mine ?? 0),
        unassigned: Number(count?.unassigned ?? 0),
        unread: Number(count?.unread ?? 0),
        handedOver: Number(count?.handed ?? 0),
      },
    })
  }),

  /** Starts an email conversation. Chats can only start from the customer: the channels allow no cold messages. */
  POST: route(async (c) => {
    const body = await jsonBody(c.req)
    // `ana@example.com` or `Ana <ana@example.com>`; a known contact's name is used when none is given.
    const mailbox = parseMailbox(requiredString(body.to, 'To', 320))
    const to = normalizeAddress(mailbox.address)
    if (!to) throw new HttpError(400, 'To must be an email address.')
    const known = await db.execute({ sql: 'SELECT name FROM contacts WHERE email = ?', args: [to] })
    const name = mailbox.name ?? (known.rows[0]?.name == null ? null : String(known.rows[0].name))
    const subject = requiredString(body.subject, 'Subject', 200)
    const settings = await readSettings()
    requireSender(settings)
    const message = withSignature(requiredString(body.body, 'Message', MAX_TEXT.email), settings.signature)

    const id = crypto.randomUUID()
    const at = new Date().toISOString()
    await db.batch([
      {
        sql: `INSERT INTO conversations (id, channel, contact_id, contact_name, subject, thread_key, status, unread, bot_active, preview, message_count, last_message_at, last_direction, assignee_id, assignee_name, created_at)
              VALUES (?, 'email', ?, ?, ?, ?, 'open', 0, 0, ?, 1, ?, 'out', ?, ?, ?)`,
        args: [id, to, name, subject, threadKey(subject), previewOf(message), at, c.user.id, displayName(c.user), at],
      },
      queued({ id: crypto.randomUUID(), channel: 'email', conversationId: id, recipient: to, recipientName: name, subject, text: message, authorName: displayName(c.user), at }),
    ])
    return json(await findConversation(id), 201)
  }),
}

/** /api/conversations/:id: a conversation with its messages, which marks it read; its status, assignee or bot (PATCH). */
export const conversation = {
  GET: route(async (c) => {
    const found = await findConversation(c.params.id)
    const messages = await conversationMessages(found.id)
    if (found.unread) await db.execute({ sql: 'UPDATE conversations SET unread = 0 WHERE id = ?', args: [found.id] })
    const gatewayUrl = await readSetting('gateway_url')
    return json({ conversation: { ...found, unread: false }, messages, canDownload: gatewayUrl !== null })
  }),

  PATCH: route(async (c) => {
    const found = await findConversation(c.params.id)
    const body = await jsonBody(c.req)
    const statements: Statement[] = []
    if (body.status !== undefined) {
      const status = oneOf(body.status, 'Status', ['open', 'done'] as const)
      // A done conversation starts over: when the customer writes again, the bot may answer first.
      statements.push(
        status === 'done'
          ? { sql: "UPDATE conversations SET status = 'done', unread = 0, bot_active = 1, handoff_reason = NULL WHERE id = ?", args: [found.id] }
          : { sql: "UPDATE conversations SET status = 'open' WHERE id = ?", args: [found.id] },
      )
    }
    if (body.assigneeId !== undefined) {
      const assigneeId = optionalString(body.assigneeId, 'Assignee', 100)
      let name: string | null = null
      if (assigneeId === c.user.id) name = displayName(c.user)
      else if (assigneeId) {
        const { members } = await c.host.get<{ members: Staff[] }>('/staff-app-members')
        const member = members.find((item) => item.id === assigneeId)
        if (!member) throw new HttpError(400, 'That person cannot use this app.')
        name = member.name?.trim() || 'Staff'
      }
      // A person who takes a conversation answers it; the bot stops.
      statements.push({
        sql: 'UPDATE conversations SET assignee_id = ?, assignee_name = ?, bot_active = CASE WHEN ? IS NULL THEN bot_active ELSE 0 END WHERE id = ?',
        args: [assigneeId, name, assigneeId, found.id],
      })
    }
    if (body.botActive !== undefined) {
      if (typeof body.botActive !== 'boolean') throw new HttpError(400, 'Bot must be on or off.')
      statements.push({ sql: 'UPDATE conversations SET bot_active = ?, handoff_reason = CASE WHEN ? THEN NULL ELSE handoff_reason END WHERE id = ?', args: [body.botActive ? 1 : 0, body.botActive ? 1 : 0, found.id] })
    }
    if (body.unread !== undefined) statements.push({ sql: 'UPDATE conversations SET unread = ? WHERE id = ?', args: [body.unread === true ? 1 : 0, found.id] })
    if (statements.length === 0) throw new HttpError(400, 'Nothing to change.')
    await db.batch(statements)
    return json(await findConversation(found.id))
  }),
}

/** /api/conversations/:id/reply: queues a reply on the conversation's channel. The gateway sends it in seconds. */
export const reply = {
  POST: route(async (c) => {
    const found = await findConversation(c.params.id)
    const body = await jsonBody(c.req)
    const settings = await readSettings()
    if (found.channel === 'email') requireSender(settings)
    if (!canReply(found.channel, found.lastInboundAt)) {
      throw new HttpError(409, 'More than 24 hours passed since the customer last wrote, so this channel does not allow a reply until they write again.')
    }
    const typed = requiredString(body.body, 'Reply', MAX_TEXT[found.channel])
    const message = found.channel === 'email' ? withSignature(typed, settings.signature) : typed
    if (message.length > MAX_TEXT[found.channel]) throw new HttpError(400, 'The reply is too long for this channel.')
    const markDone = body.markDone === true
    const at = new Date().toISOString()

    await db.batch([
      queued({
        id: crypto.randomUUID(),
        channel: found.channel,
        conversationId: found.id,
        recipient: found.contactId,
        recipientName: found.contactName,
        subject: found.channel === 'email' ? replySubject(found.subject) : null,
        text: message,
        authorName: displayName(c.user),
        at,
      }),
      {
        sql: `UPDATE conversations SET message_count = message_count + 1, last_message_at = ?, last_direction = 'out', unread = 0, preview = ?,
                bot_active = CASE WHEN ? THEN 1 ELSE 0 END, handoff_reason = NULL,
                status = CASE WHEN ? THEN 'done' ELSE status END,
                assignee_id = coalesce(assignee_id, ?), assignee_name = coalesce(assignee_name, ?)
              WHERE id = ?`,
        args: [at, previewOf(message), markDone ? 1 : 0, markDone ? 1 : 0, c.user.id, displayName(c.user), found.id],
      },
    ])
    return json(await findConversation(found.id), 201)
  }),
}

/** /api/messages/:id/retry: queues a message that failed to send again. */
export const retry = {
  POST: route(async (c) => {
    const result = await db.execute({
      sql: "UPDATE messages SET status = 'queued', error = NULL, claimed_at = NULL WHERE id = ? AND direction = 'out' AND status = 'failed' RETURNING conversation_id",
      args: [c.params.id],
    })
    if (!result.rows[0]) throw new HttpError(404, 'No failed message to send again.')
    return json({ retried: true })
  }),
}

/**
 * /api/messages/:id/attachments/:attachmentId: a link to download a received email's file. The gateway serves it:
 * the link carries an expiry and a signature with the secret the gateway keeps in settings.
 */
export const attachment = {
  GET: route(async (c) => {
    const result = await db.execute({ sql: "SELECT external_id, attachments FROM messages WHERE id = ? AND direction = 'in' AND channel = 'email'", args: [c.params.id] })
    const row = result.rows[0] as Row | undefined
    if (!row) throw new HttpError(404, 'Email not found.')
    const files = JSON.parse(String(row.attachments)) as Attachment[]
    if (!files.some((file) => file.id === c.params.attachmentId)) throw new HttpError(404, 'Attachment not found.')
    const [base, secret] = await Promise.all([readSetting('gateway_url'), readSetting('gateway_link_secret')])
    if (!base || !secret) throw new HttpError(409, 'The message service is not set up to serve files yet.')

    const path = `/files/email/${encodeURIComponent(String(row.external_id))}/${encodeURIComponent(c.params.attachmentId)}`
    const expires = Math.floor(Date.now() / 1000) + 300
    const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign'])
    const signature = Buffer.from(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${path}:${expires}`))).toString('base64url')
    return json({ url: `${base.replace(/\/$/, '')}${path}?expires=${expires}&signature=${signature}` })
  }),
}

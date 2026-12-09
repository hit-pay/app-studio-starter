import { isUnsubscribe, previewOf, threadKey, type Channel, type MessageStatus } from '../../backend/src/lib/inbox.ts'
import { db, isConstraintError, type Statement } from './db.ts'

// Writing what the channels report into the app's database: incoming messages join their conversation, and sent
// messages move on as the channel reports delivery.

export type Inbound = {
  channel: Channel
  /** The channel's id of the message, so a webhook delivered twice adds the message once. */
  externalId: string
  /** The customer on the channel: email address, WhatsApp number, Telegram chat id, Meta user id. */
  contactId: string
  contactName: string | null
  text: string
  html?: string | null
  subject?: string | null
  messageId?: string | null
  attachments?: { id: string; filename: string; contentType: string | null; size: number | null }[]
  at: string
}

/** An email thread continues with a new email of the same subject within this many days. */
const THREAD_DAYS = 60

/** Whether this message is already stored: webhooks are delivered at least once. */
export async function knownInbound(channel: Channel, externalId: string): Promise<boolean> {
  const rows = await db.execute({ sql: "SELECT 1 FROM messages WHERE channel = ? AND direction = 'in' AND external_id = ?", args: [channel, externalId] })
  return rows.length > 0
}

/**
 * Adds a customer's message to its conversation, opening one when needed, in one transaction. Email threads by subject;
 * a chat channel has one conversation per customer, which reopens when they write again. False when it was stored
 * before.
 */
export async function receive(inbound: Inbound): Promise<{ added: boolean; conversationId: string | null; newConversation: boolean }> {
  const key = inbound.channel === 'email' ? threadKey(inbound.subject ?? '') : ''
  const existing = await db.execute(
    inbound.channel === 'email'
      ? {
          sql: "SELECT id FROM conversations WHERE channel = 'email' AND contact_id = ? AND thread_key = ? AND last_message_at >= ? ORDER BY last_message_at DESC LIMIT 1",
          args: [inbound.contactId, key, new Date(Date.parse(inbound.at) - THREAD_DAYS * 86_400_000).toISOString()],
        }
      : { sql: 'SELECT id FROM conversations WHERE channel = ? AND contact_id = ? ORDER BY last_message_at DESC LIMIT 1', args: [inbound.channel, inbound.contactId] },
  )
  // A chat channel's conversation id is fixed per customer; an email thread's is new for each subject.
  const conversationId = existing[0] ? String(existing[0].id) : inbound.channel === 'email' ? crypto.randomUUID() : `${inbound.channel}:${inbound.contactId}`
  const unsubscribe = inbound.channel === 'email' && isUnsubscribe(inbound.subject ?? '')
  const preview = previewOf(inbound.text) ?? (inbound.attachments?.length ? `[${inbound.attachments.length} attachment${inbound.attachments.length === 1 ? '' : 's'}]` : null)

  const statements: Statement[] = [
    {
      sql: `INSERT INTO messages (id, channel, direction, author, author_name, conversation_id, subject, text_body, html_body, attachments, external_id, message_id, status, bot_state, created_at)
            VALUES (?, ?, 'in', 'customer', ?, ?, ?, ?, ?, ?, ?, ?, 'received', ?, ?)`,
      args: [
        crypto.randomUUID(),
        inbound.channel,
        inbound.contactName,
        conversationId,
        inbound.subject ?? null,
        inbound.text,
        inbound.html ?? null,
        JSON.stringify(inbound.attachments ?? []),
        inbound.externalId,
        inbound.messageId ?? null,
        // An unsubscribe request needs no answer.
        unsubscribe ? null : 'pending',
        inbound.at,
      ],
    },
  ]
  // One statement whether the conversation exists or not, so two messages arriving at once never open two.
  statements.push({
    sql: `INSERT INTO conversations (id, channel, contact_id, contact_name, subject, thread_key, status, unread, bot_active, preview, message_count, last_message_at, last_direction, last_inbound_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, 1, ?, 'in', ?, ?)
          ON CONFLICT (id) DO UPDATE SET
            status = CASE WHEN ? THEN conversations.status ELSE 'open' END, unread = 1, summary = NULL, message_count = conversations.message_count + 1,
            contact_name = coalesce(excluded.contact_name, conversations.contact_name), preview = excluded.preview, last_direction = 'in',
            last_message_at = max(conversations.last_message_at, excluded.last_message_at), last_inbound_at = max(coalesce(conversations.last_inbound_at, ''), excluded.last_inbound_at)`,
    args: [conversationId, inbound.channel, inbound.contactId, inbound.contactName, inbound.subject ?? null, key, unsubscribe ? 'done' : 'open', preview, inbound.at, inbound.at, inbound.at, unsubscribe ? 1 : 0],
  })
  if (unsubscribe) statements.push({ sql: 'UPDATE contacts SET unsubscribed_at = ? WHERE email = ? AND unsubscribed_at IS NULL', args: [inbound.at, inbound.contactId] })

  try {
    await db.batch(statements)
    return { added: true, conversationId, newConversation: !existing[0] }
  } catch (error) {
    if (isConstraintError(error)) return { added: false, conversationId: null, newConversation: false }
    throw error
  }
}

const RANK: Partial<Record<MessageStatus, number>> = { queued: 0, sending: 1, sent: 2, delivered: 3, read: 4 }

/**
 * Moves a sent message on as the channel reports it. Reports can arrive out of order, so a message never moves back
 * (read stays read when "delivered" comes late); a failure wins over everything but read.
 */
export async function updateStatus(channel: Channel, externalId: string, status: 'delivered' | 'read' | 'failed', error: string | null = null): Promise<void> {
  const lower = status === 'failed' ? ['queued', 'sending', 'sent', 'delivered'] : Object.keys(RANK).filter((key) => RANK[key as MessageStatus]! < RANK[status]!)
  await db.execute({
    sql: `UPDATE messages SET status = ?, error = ? WHERE channel = ? AND direction = 'out' AND external_id = ? AND status IN (${lower.map(() => '?').join(', ')})`,
    args: [status, error, channel, externalId, ...lower],
  })
}

/** Messenger and Instagram report reading up to a time: every message sent to the customer before it was read. */
export async function markReadUntil(channel: Channel, contactId: string, until: string): Promise<void> {
  await db.execute({
    sql: `UPDATE messages SET status = 'read' WHERE channel = ? AND direction = 'out' AND recipient = ? AND status IN ('sent', 'delivered') AND sent_at <= ?`,
    args: [channel, contactId, until],
  })
}

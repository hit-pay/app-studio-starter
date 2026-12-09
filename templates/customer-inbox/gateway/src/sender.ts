import type { Row } from '@libsql/client/web'

import { campaignFooter, canReply, personalize, textToHtml, withSignature, type Channel } from '../../backend/src/lib/inbox.ts'
import { ChannelError } from './channels/http.ts'
import { sendPageMessage, sendWhatsApp } from './channels/meta.ts'
import { sendEmail, sendEmailBatch, type OutgoingEmail } from './channels/resend.ts'
import { sendTelegram } from './channels/telegram.ts'
import { db, readSettings } from './db.ts'

// The outbox: messages the app queued (staff replies, campaigns, tests) and the bot's answers. Each tick claims what
// is due, sends it on its channel and records the channel's id, so delivery reports can find it later.
//
// A claim is one UPDATE … RETURNING, so two gateway processes never send the same message. A message whose sender
// died mid-send is claimed again after CLAIM_STALE_MS; after MAX_ATTEMPTS it fails.

const BATCH = 100
const CLAIM_STALE_MS = 2 * 60_000
/** A message that failed for a reason that may pass waits this long before the next try. */
const RETRY_AFTER_MS = 30_000
const MAX_ATTEMPTS = 3

type Outgoing = {
  id: string
  channel: Channel
  conversationId: string | null
  campaignId: string | null
  recipient: string
  recipientName: string | null
  subject: string | null
  text: string | null
  attempts: number
}

function outgoingOf(row: Row): Outgoing {
  return {
    id: String(row.id),
    channel: String(row.channel) as Channel,
    conversationId: row.conversation_id == null ? null : String(row.conversation_id),
    campaignId: row.campaign_id == null ? null : String(row.campaign_id),
    recipient: String(row.recipient ?? ''),
    recipientName: row.recipient_name == null ? null : String(row.recipient_name),
    subject: row.subject == null ? null : String(row.subject),
    text: row.text_body == null ? null : String(row.text_body),
    attempts: Number(row.attempts),
  }
}

async function claim(now: number): Promise<Outgoing[]> {
  const rows = await db.execute({
    sql: `UPDATE messages SET status = 'sending', claimed_at = ?, attempts = attempts + 1
          WHERE id IN (
            SELECT id FROM messages
            WHERE direction = 'out' AND ((status = 'queued' AND (claimed_at IS NULL OR claimed_at < ?)) OR (status = 'sending' AND claimed_at < ?))
            ORDER BY created_at LIMIT ?
          )
          RETURNING *`,
    args: [new Date(now).toISOString(), new Date(now - RETRY_AFTER_MS).toISOString(), new Date(now - CLAIM_STALE_MS).toISOString(), BATCH],
  })
  return rows.map(outgoingOf)
}

async function sent(id: string, externalId: string): Promise<void> {
  const at = new Date().toISOString()
  await db.execute({
    sql: "UPDATE messages SET status = 'sent', external_id = ?, sent_at = ?, error = NULL, claimed_at = NULL WHERE id = ? AND status = 'sending'",
    args: [externalId, at, id],
  })
}

async function failed(message: Outgoing, error: unknown): Promise<void> {
  const text = error instanceof Error ? error.message : String(error)
  const final = !(error instanceof ChannelError) || error.permanent || message.attempts >= MAX_ATTEMPTS
  if (!final) console.warn(`Sending ${message.channel} message ${message.id} failed, will try again: ${text}`)
  else console.error(`Sending ${message.channel} message ${message.id} failed: ${text}`)
  await db.execute({
    sql: `UPDATE messages SET status = ?, error = ?, claimed_at = ? WHERE id = ? AND status = 'sending'`,
    args: [final ? 'failed' : 'queued', text, new Date().toISOString(), message.id],
  })
}

type Sender = { from: string; fromAddress: string; fromName: string | null; signature: string | null }

async function emailSender(): Promise<Sender> {
  const settings = await readSettings()
  const fromAddress = settings.get('from_address')
  if (!fromAddress) throw new ChannelError('No sending address: set it in the app\'s Settings.', true)
  const fromName = settings.get('from_name') ?? null
  const quoted = fromName && /[",;<>@()]/.test(fromName) ? `"${fromName.replace(/["\\]/g, '\\$&')}"` : fromName
  return { from: quoted ? `${quoted} <${fromAddress}>` : fromAddress, fromAddress, fromName, signature: settings.get('signature') ?? null }
}

/** A reply in an email thread: Re: subject, and In-Reply-To and References to the customer's emails. */
async function threadHeaders(conversationId: string | null): Promise<Record<string, string>> {
  if (!conversationId) return {}
  const rows = await db.execute({
    sql: "SELECT message_id FROM messages WHERE conversation_id = ? AND direction = 'in' AND message_id IS NOT NULL ORDER BY created_at DESC LIMIT 10",
    args: [conversationId],
  })
  const ids = rows.map((row) => String(row.message_id)).reverse()
  return ids.length ? { 'In-Reply-To': ids.at(-1)!, References: ids.join(' ') } : {}
}

/** WhatsApp, Instagram and Messenger refuse a free reply more than 24 hours after the customer's last message. */
async function checkWindow(message: Outgoing): Promise<void> {
  if (!message.conversationId) return
  const rows = await db.execute({ sql: 'SELECT last_inbound_at FROM conversations WHERE id = ?', args: [message.conversationId] })
  const last = rows[0]?.last_inbound_at
  if (!canReply(message.channel, last == null ? null : String(last))) {
    throw new ChannelError('More than 24 hours passed since the customer last wrote, so the channel does not allow this reply.', true)
  }
}

async function sendOne(message: Outgoing): Promise<string> {
  const text = message.text ?? ''
  switch (message.channel) {
    case 'email': {
      const sender = await emailSender()
      return sendEmail({ from: sender.from, to: [message.recipient], subject: message.subject ?? '(no subject)', text, html: textToHtml(text), headers: await threadHeaders(message.conversationId) })
    }
    case 'whatsapp':
      await checkWindow(message)
      return sendWhatsApp(message.recipient, text)
    case 'instagram':
    case 'messenger':
      await checkWindow(message)
      return sendPageMessage(message.channel, message.recipient, text)
    case 'telegram':
      return sendTelegram(message.recipient, text)
  }
}

/** A campaign's emails, personalized per contact, in one Resend batch. */
async function sendCampaign(campaignId: string, messages: Outgoing[]): Promise<void> {
  try {
    const rows = await db.execute({ sql: 'SELECT subject, body FROM campaigns WHERE id = ?', args: [campaignId] })
    if (!rows[0]) throw new ChannelError('The campaign was deleted.', true)
    const sender = await emailSender()
    const emails: OutgoingEmail[] = messages.map((message) => {
      const body = `${withSignature(personalize(String(rows[0]!.body), message.recipientName), sender.signature)}\n\n${campaignFooter(sender.fromName)}`
      return {
        from: sender.from,
        to: [message.recipient],
        subject: personalize(String(rows[0]!.subject), message.recipientName),
        text: body,
        html: textToHtml(body),
        headers: { 'List-Unsubscribe': `<mailto:${sender.fromAddress}?subject=unsubscribe>` },
        tags: [{ name: 'campaign', value: campaignId.replace(/[^A-Za-z0-9_-]/g, '') }],
      }
    })
    const ids = await sendEmailBatch(emails)
    const at = new Date().toISOString()
    await db.batch(
      messages.map((message, index) => ({
        sql: `UPDATE messages SET status = 'sent', external_id = ?, sent_at = ?, subject = ?, text_body = ?, error = NULL, claimed_at = NULL WHERE id = ? AND status = 'sending'`,
        args: [ids[index]!, at, emails[index]!.subject, emails[index]!.text, message.id],
      })),
    )
  } catch (error) {
    for (const message of messages) await failed(message, error)
  }
}

/** Sends what is due. Returns how many messages it handled, so the loop knows whether to look again at once. */
export async function sendDue(now = Date.now()): Promise<number> {
  const due = await claim(now)
  const campaigns = new Map<string, Outgoing[]>()
  const singles: Outgoing[] = []
  for (const message of due) {
    if (message.channel === 'email' && message.campaignId) campaigns.set(message.campaignId, [...(campaigns.get(message.campaignId) ?? []), message])
    else singles.push(message)
  }
  for (const [campaignId, messages] of campaigns) await sendCampaign(campaignId, messages)
  for (const message of singles) {
    try {
      await sent(message.id, await sendOne(message))
    } catch (error) {
      await failed(message, error)
    }
  }
  return due.length
}

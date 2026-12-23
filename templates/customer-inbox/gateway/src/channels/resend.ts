import { htmlToText, parseMailbox } from '../../../backend/src/lib/inbox.ts'
import { config } from '../config.ts'
import type { Inbound } from '../store.ts'
import { ChannelError, requestJson } from './http.ts'

// Email through Resend: its webhook reports received emails (email.received, with the email's id only) and what
// happened to sent ones (delivered, opened, bounced, …). The body of a received email is read from its API.

export type ResendEvent = { type: string; created_at?: string; data?: { email_id?: string; [key: string]: unknown } }

type ReceivedEmail = {
  id: string
  from: string
  to?: string[] | null
  subject?: string | null
  created_at: string
  html?: string | null
  text?: string | null
  message_id?: string | null
  attachments?: { id: string; filename?: string | null; content_type?: string | null; size?: number | null }[] | null
}

export type OutgoingEmail = {
  from: string
  to: string[]
  subject: string
  text: string
  html: string
  reply_to?: string
  headers?: Record<string, string>
  tags?: { name: string; value: string }[]
}

function api(path: string): string {
  return `${config.resend.apiUrl}${path}`
}

function headers(): Record<string, string> {
  if (!config.resend.apiKey) throw new ChannelError('Email is not set up in the gateway.', true)
  return { authorization: `Bearer ${config.resend.apiKey}`, 'content-type': 'application/json' }
}

/** A received email as an inbound message, read from Resend by the id the webhook gave. */
export async function receivedEmail(emailId: string): Promise<Inbound> {
  const email = await requestJson<ReceivedEmail>(api(`/emails/receiving/${encodeURIComponent(emailId)}`), { label: 'Resend', headers: headers() })
  const { address, name } = parseMailbox(email.from)
  const html = email.html?.trim() || null
  return {
    channel: 'email',
    externalId: email.id,
    contactId: address,
    contactName: name,
    subject: email.subject?.trim() || '(no subject)',
    text: email.text?.trim() || (html ? htmlToText(html) : ''),
    html,
    messageId: email.message_id ?? null,
    attachments: (email.attachments ?? []).map((file) => ({ id: file.id, filename: file.filename ?? 'attachment', contentType: file.content_type ?? null, size: file.size ?? null })),
    at: new Date(Date.parse(email.created_at) || Date.now()).toISOString(),
  }
}

/** The delivery status a Resend event means for a sent email, or null for events that change nothing. */
export function emailStatus(event: ResendEvent): { status: 'delivered' | 'read' | 'failed'; error: string | null } | null {
  switch (event.type) {
    case 'email.delivered':
      return { status: 'delivered', error: null }
    case 'email.opened':
    case 'email.clicked':
      return { status: 'read', error: null }
    case 'email.bounced':
      return { status: 'failed', error: 'The email bounced.' }
    case 'email.complained':
      return { status: 'failed', error: 'The customer marked the email as spam.' }
    case 'email.failed':
      return { status: 'failed', error: 'Resend could not send the email.' }
    case 'email.suppressed':
      return { status: 'failed', error: 'Resend did not send it: the address is on the suppression list.' }
    default:
      return null
  }
}

export async function sendEmail(email: OutgoingEmail): Promise<string> {
  const result = await requestJson<{ id?: string }>(api('/emails'), { label: 'Resend', method: 'POST', headers: headers(), body: JSON.stringify(email) })
  if (!result.id) throw new ChannelError('Resend did not return an email id.', false)
  return result.id
}

/** Up to 100 emails in one call; the ids come back in the same order. */
export async function sendEmailBatch(emails: OutgoingEmail[]): Promise<string[]> {
  const result = await requestJson<{ data?: { id: string }[] }>(api('/emails/batch'), { label: 'Resend', method: 'POST', headers: headers(), body: JSON.stringify(emails) })
  const ids = (result.data ?? []).map((item) => item.id)
  if (ids.length !== emails.length) throw new ChannelError(`Resend returned ${ids.length} ids for ${emails.length} emails.`, false)
  return ids
}

/** A short-lived download link for a received email's file. */
export async function attachmentUrl(emailId: string, attachmentId: string): Promise<string> {
  const file = await requestJson<{ download_url?: string }>(api(`/emails/receiving/${encodeURIComponent(emailId)}/attachments/${encodeURIComponent(attachmentId)}`), {
    label: 'Resend',
    headers: headers(),
  })
  if (!file.download_url) throw new ChannelError('Resend did not give a download link.', false)
  return file.download_url
}

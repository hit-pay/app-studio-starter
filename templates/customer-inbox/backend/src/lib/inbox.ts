// What the app and the gateway share about channels, messages and text. Plain functions without imports, so the
// gateway (gateway/) can use them too.

export const CHANNELS = ['email', 'whatsapp', 'telegram', 'instagram', 'messenger'] as const
export type Channel = (typeof CHANNELS)[number]

export const CHANNEL_LABEL: Record<Channel, string> = {
  email: 'Email',
  whatsapp: 'WhatsApp',
  telegram: 'Telegram',
  instagram: 'Instagram',
  messenger: 'Messenger',
}

export type MessageStatus = 'received' | 'queued' | 'sending' | 'sent' | 'delivered' | 'read' | 'failed'
export type Author = 'customer' | 'staff' | 'bot'
export type ConversationStatus = 'open' | 'done'

/**
 * Channels that allow a free reply only within 24 hours of the customer's last message. After that WhatsApp needs an
 * approved template, and Instagram and Messenger a message tag, which this app does not send.
 */
export const REPLY_WINDOW_HOURS: Partial<Record<Channel, number>> = { whatsapp: 24, instagram: 24, messenger: 24 }

/** When a reply on this channel stops being allowed, or null when it always is. */
export function replyWindowEnds(channel: Channel, lastInboundAt: string | null): string | null {
  const hours = REPLY_WINDOW_HOURS[channel]
  if (!hours) return null
  if (!lastInboundAt) return new Date(0).toISOString()
  return new Date(Date.parse(lastInboundAt) + hours * 3_600_000).toISOString()
}

export function canReply(channel: Channel, lastInboundAt: string | null, now = Date.now()): boolean {
  const ends = replyWindowEnds(channel, lastInboundAt)
  return ends === null || Date.parse(ends) > now
}

/** The longest text one message may carry on each channel. Longer replies are refused before they are queued. */
export const MAX_TEXT: Record<Channel, number> = { email: 20_000, whatsapp: 4096, telegram: 4096, instagram: 1000, messenger: 2000 }

// Text --------------------------------------------------------------------------------------------------------------

/** The subject that identifies an email thread: without Re:, Fwd: and the like, in lower case. */
export function threadKey(subject: string): string {
  let key = subject.trim()
  for (let i = 0; i < 5; i++) {
    const next = key.replace(/^(re|fw|fwd|aw|wg|sv|antw|balas|tr)\s*(\[\d+\])?\s*:\s*/i, '')
    if (next === key) break
    key = next
  }
  return key.toLowerCase().replace(/\s+/g, ' ')
}

export function replySubject(subject: string | null): string {
  const value = subject?.trim() || '(no subject)'
  return /^re\s*:/i.test(value) ? value : `Re: ${value}`
}

const ADDRESS = /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/

/** A bare email address in lower case, or null when it is not one. */
export function normalizeAddress(value: string): string | null {
  const address = value.trim().toLowerCase()
  return ADDRESS.test(address) ? address : null
}

/** `Ana <ana@example.com>` → { address: 'ana@example.com', name: 'Ana' }. */
export function parseMailbox(value: string): { address: string; name: string | null } {
  const match = /^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/.exec(value)
  const address = normalizeAddress(match ? match[2]! : value) ?? value.trim().toLowerCase()
  return { address, name: match?.[1]?.trim() || null }
}

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char]!)
}

/** Plain text as simple HTML: paragraphs, line breaks and links. Staff write plain text; emails carry both. */
export function textToHtml(text: string): string {
  const paragraphs = text
    .trim()
    .split(/\n{2,}/)
    .map((paragraph) => {
      const html = escapeHtml(paragraph).replace(/https?:\/\/[^\s<]+[^\s<.,;:!?)]/g, (url) => `<a href="${url}">${url}</a>`)
      return `<p style="margin:0 0 16px">${html.replace(/\n/g, '<br>')}</p>`
    })
    .join('')
  return `<div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:15px;line-height:1.55;color:#111">${paragraphs}</div>`
}

/** Readable text of an HTML email, for previews and for the AI. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h\d)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim()
}

/** The text of an email without the earlier emails quoted under it. */
export function withoutQuote(text: string): string {
  const lines = text.split('\n')
  const cut = lines.findIndex((line) => /^>/.test(line) || /^On .+wrote:$/i.test(line.trim()) || /^-{2,}\s*Original Message/i.test(line.trim()))
  return (cut > 0 ? lines.slice(0, cut) : lines).join('\n').trim()
}

/** A one-line preview of a message for the inbox list. */
export function previewOf(text: string | null): string | null {
  if (!text) return null
  const line = withoutQuote(text).replace(/\s+/g, ' ').trim()
  return line ? line.slice(0, 160) : null
}

export function withSignature(body: string, signature: string | null): string {
  return signature?.trim() ? `${body.trim()}\n\n${signature.trim()}` : body.trim()
}

// Campaigns ---------------------------------------------------------------------------------------------------------

/** `{{name}}` or `{{name|fallback}}` → the contact's first name, or the fallback when there is none. */
export function personalize(text: string, name: string | null): string {
  const first = name?.trim().split(/\s+/)[0] ?? ''
  return text.replace(/\{\{\s*name\s*(?:\|\s*([^}]*?)\s*)?\}\}/gi, (_, fallback: string | undefined) => first || fallback || '')
}

/** The end of every campaign email: how to stop them. Replying "unsubscribe" unsubscribes (see isUnsubscribe). */
export function campaignFooter(business: string | null): string {
  return `—\nYou get this email as a customer of ${business || 'us'}. To stop these emails, reply with the subject "unsubscribe".`
}

/** An email asking to stop campaigns: its subject is "unsubscribe" or "stop", as the footer and header ask for. */
export function isUnsubscribe(subject: string): boolean {
  return /^(stop|unsubscribe)\b/i.test(threadKey(subject))
}

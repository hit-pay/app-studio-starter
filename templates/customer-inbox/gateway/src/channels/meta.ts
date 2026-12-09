import type { Channel } from '../../../backend/src/lib/inbox.ts'
import { config } from '../config.ts'
import type { Inbound } from '../store.ts'
import { ChannelError, requestJson } from './http.ts'

// WhatsApp (Cloud API), Messenger and Instagram all post to one Meta webhook. Its `object` says which:
// whatsapp_business_account, page or instagram.

export type MetaEvent =
  | { kind: 'message'; inbound: Inbound }
  | { kind: 'status'; channel: Channel; externalId: string; status: 'delivered' | 'read' | 'failed'; error: string | null }
  | { kind: 'read'; channel: Channel; contactId: string; until: string }

type WhatsAppMessage = {
  from: string
  id: string
  timestamp: string
  type: string
  text?: { body?: string }
  image?: { caption?: string }
  video?: { caption?: string }
  document?: { caption?: string; filename?: string }
  button?: { text?: string }
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }
  location?: { name?: string; address?: string; latitude?: number; longitude?: number }
}
type WhatsAppValue = {
  metadata?: { phone_number_id?: string }
  contacts?: { wa_id?: string; profile?: { name?: string } }[]
  messages?: WhatsAppMessage[]
  statuses?: { id: string; status: string; errors?: { title?: string; message?: string }[] }[]
}
type Messaging = {
  sender?: { id?: string }
  recipient?: { id?: string }
  timestamp?: number
  message?: { mid?: string; text?: string; is_echo?: boolean; attachments?: { type?: string }[] }
  delivery?: { mids?: string[] }
  read?: { watermark?: number }
}
type MetaPayload = {
  object?: string
  entry?: { id?: string; changes?: { field?: string; value?: WhatsAppValue }[]; messaging?: Messaging[] }[]
}

/** What a WhatsApp message says as text. Media is not downloaded: the inbox shows its kind and caption. */
function whatsAppText(message: WhatsAppMessage): string {
  switch (message.type) {
    case 'text':
      return message.text?.body ?? ''
    case 'button':
      return message.button?.text ?? ''
    case 'interactive':
      return message.interactive?.button_reply?.title ?? message.interactive?.list_reply?.title ?? ''
    case 'location': {
      const place = [message.location?.name, message.location?.address].filter(Boolean).join(', ')
      return `[Location] ${place || `${message.location?.latitude}, ${message.location?.longitude}`}`
    }
    case 'image':
    case 'video':
    case 'document':
    case 'audio':
    case 'sticker': {
      const media = message[message.type as 'image' | 'video' | 'document']
      const caption = media && 'caption' in media ? media.caption : undefined
      return `[${message.type[0]!.toUpperCase()}${message.type.slice(1)}]${caption ? ` ${caption}` : ''}`
    }
    default:
      return `[${message.type}]`
  }
}

function chatText(message: NonNullable<Messaging['message']>): string {
  if (message.text) return message.text
  const kinds = (message.attachments ?? []).map((attachment) => attachment.type ?? 'attachment')
  return kinds.length ? kinds.map((kind) => `[${kind[0]!.toUpperCase()}${kind.slice(1)}]`).join(' ') : ''
}

function iso(seconds: number | string | undefined): string {
  const value = Number(seconds)
  if (!Number.isFinite(value) || value <= 0) return new Date().toISOString()
  // WhatsApp sends seconds; Messenger and Instagram send milliseconds.
  return new Date(value > 1e12 ? value : value * 1000).toISOString()
}

/** The events in one Meta webhook delivery. Unknown parts are skipped, so new Meta fields never break it. */
export function parseMeta(payload: MetaPayload): MetaEvent[] {
  const events: MetaEvent[] = []
  for (const entry of payload.entry ?? []) {
    if (payload.object === 'whatsapp_business_account') {
      for (const change of entry.changes ?? []) {
        const value = change.value
        if (change.field !== 'messages' || !value) continue
        if (config.whatsapp.phoneNumberId && value.metadata?.phone_number_id && value.metadata.phone_number_id !== config.whatsapp.phoneNumberId) continue
        for (const message of value.messages ?? []) {
          const contact = value.contacts?.find((item) => item.wa_id === message.from) ?? value.contacts?.[0]
          events.push({
            kind: 'message',
            inbound: { channel: 'whatsapp', externalId: message.id, contactId: message.from, contactName: contact?.profile?.name?.trim() || null, text: whatsAppText(message), at: iso(message.timestamp) },
          })
        }
        for (const status of value.statuses ?? []) {
          const mapped = status.status === 'delivered' ? 'delivered' : status.status === 'read' ? 'read' : status.status === 'failed' ? 'failed' : null
          if (!mapped) continue
          const error = status.errors?.map((item) => item.message ?? item.title).filter(Boolean).join('; ') || null
          events.push({ kind: 'status', channel: 'whatsapp', externalId: status.id, status: mapped, error })
        }
      }
      continue
    }

    const channel: Channel | null = payload.object === 'page' ? 'messenger' : payload.object === 'instagram' ? 'instagram' : null
    if (!channel) continue
    for (const messaging of entry.messaging ?? []) {
      const sender = messaging.sender?.id
      if (!sender) continue
      if (messaging.message) {
        // Echoes are the business's own messages, including the ones this gateway sent.
        if (messaging.message.is_echo || (channel === 'instagram' && sender === config.instagram.accountId)) continue
        if (!messaging.message.mid) continue
        events.push({ kind: 'message', inbound: { channel, externalId: messaging.message.mid, contactId: sender, contactName: null, text: chatText(messaging.message), at: iso(messaging.timestamp) } })
      }
      for (const mid of messaging.delivery?.mids ?? []) events.push({ kind: 'status', channel, externalId: mid, status: 'delivered', error: null })
      if (messaging.read?.watermark) events.push({ kind: 'read', channel, contactId: sender, until: iso(messaging.read.watermark) })
    }
  }
  return events
}

function graph(path: string): string {
  return `${config.meta.graphUrl}/${config.meta.version}${path}`
}

/** The name Messenger or Instagram gives a customer, or null when the profile is not readable. */
export async function profileName(channel: 'messenger' | 'instagram', userId: string): Promise<string | null> {
  const token = channel === 'messenger' ? config.messenger.pageToken : config.instagram.pageToken
  if (!token) return null
  const fields = channel === 'messenger' ? 'first_name,last_name' : 'name,username'
  try {
    const profile = await requestJson<{ first_name?: string; last_name?: string; name?: string; username?: string }>(
      `${graph(`/${encodeURIComponent(userId)}`)}?fields=${fields}&access_token=${encodeURIComponent(token)}`,
      { label: channel === 'messenger' ? 'Messenger' : 'Instagram' },
    )
    const name = [profile.first_name, profile.last_name].filter(Boolean).join(' ') || profile.name || (profile.username ? `@${profile.username}` : '')
    return name.trim() || null
  } catch {
    return null
  }
}

export async function sendWhatsApp(to: string, text: string): Promise<string> {
  const { token, phoneNumberId } = config.whatsapp
  if (!token || !phoneNumberId) throw new ChannelError('WhatsApp is not set up in the gateway.', true)
  const result = await requestJson<{ messages?: { id: string }[] }>(graph(`/${phoneNumberId}/messages`), {
    label: 'WhatsApp',
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', recipient_type: 'individual', to, type: 'text', text: { preview_url: true, body: text } }),
  })
  const id = result.messages?.[0]?.id
  if (!id) throw new ChannelError('WhatsApp did not return a message id.', false)
  return id
}

/** Messenger, and Instagram linked to a Facebook Page: the Send API with the page's token. */
export async function sendPageMessage(channel: 'messenger' | 'instagram', recipientId: string, text: string): Promise<string> {
  const token = channel === 'messenger' ? config.messenger.pageToken : config.instagram.pageToken
  if (!token) throw new ChannelError(`${channel === 'messenger' ? 'Messenger' : 'Instagram'} is not set up in the gateway.`, true)
  const result = await requestJson<{ message_id?: string }>(`${graph('/me/messages')}?access_token=${encodeURIComponent(token)}`, {
    label: channel === 'messenger' ? 'Messenger' : 'Instagram',
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ recipient: { id: recipientId }, messaging_type: 'RESPONSE', message: { text } }),
  })
  if (!result.message_id) throw new ChannelError('Meta did not return a message id.', false)
  return result.message_id
}

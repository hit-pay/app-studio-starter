import { config } from '../config.ts'
import type { Inbound } from '../store.ts'
import { ChannelError, requestJson } from './http.ts'

// Telegram: a bot receives updates on its webhook (setWebhook with a secret_token) and answers with sendMessage.
// Only private chats with the bot are customers; groups are ignored.

type TelegramMessage = {
  message_id: number
  date: number
  chat: { id: number | string; type: string; first_name?: string; last_name?: string; username?: string }
  from?: { first_name?: string; last_name?: string; username?: string; is_bot?: boolean }
  text?: string
  caption?: string
  photo?: unknown[]
  document?: { file_name?: string }
  voice?: unknown
  sticker?: { emoji?: string }
  location?: { latitude: number; longitude: number }
}

export type TelegramUpdate = { update_id: number; message?: TelegramMessage; edited_message?: TelegramMessage }

function text(message: TelegramMessage): string {
  if (message.text) return message.text
  const kind = message.photo ? 'Photo' : message.document ? `Document ${message.document.file_name ?? ''}`.trim() : message.voice ? 'Voice message' : message.sticker ? `Sticker ${message.sticker.emoji ?? ''}`.trim() : message.location ? `Location ${message.location.latitude}, ${message.location.longitude}` : 'Message'
  return `[${kind}]${message.caption ? ` ${message.caption}` : ''}`
}

export function parseTelegram(update: TelegramUpdate): Inbound | null {
  const message = update.message
  if (!message || message.chat.type !== 'private' || message.from?.is_bot) return null
  const name = [message.from?.first_name ?? message.chat.first_name, message.from?.last_name ?? message.chat.last_name].filter(Boolean).join(' ').trim()
  const username = message.from?.username ?? message.chat.username
  // /start is how a customer opens a chat with a bot: keep it, so the bot can greet them.
  return {
    channel: 'telegram',
    // Message ids are unique within a chat.
    externalId: `${message.chat.id}:${message.message_id}`,
    contactId: String(message.chat.id),
    contactName: name || (username ? `@${username}` : null),
    text: text(message),
    at: new Date(message.date * 1000).toISOString(),
  }
}

export async function sendTelegram(chatId: string, body: string): Promise<string> {
  if (!config.telegram.token) throw new ChannelError('Telegram is not set up in the gateway.', true)
  const result = await requestJson<{ ok: boolean; result?: { message_id: number }; description?: string }>(`${config.telegram.apiUrl}/bot${config.telegram.token}/sendMessage`, {
    label: 'Telegram',
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text: body }),
  })
  if (!result.ok || !result.result) throw new ChannelError(`Telegram refused the message: ${result.description ?? 'unknown error'}`, true)
  return `${chatId}:${result.result.message_id}`
}

import type { Channel } from '../../backend/src/lib/inbox.ts'

// The gateway's settings, all from its environment (see .env.example). A channel is on when its credentials are
// set; the gateway reports which ones to the app, which shows them in Settings.

function optional(name: string): string | null {
  return process.env[name]?.trim() || null
}

function required(name: string): string {
  const value = optional(name)
  if (!value) throw new Error(`${name} is not configured. See gateway/.env.example.`)
  return value
}

export const config = {
  port: Number(optional('PORT') ?? 4100),
  /** Where the gateway is reachable from the internet, for webhooks and file links, e.g. https://inbox.example.com. */
  publicUrl: optional('PUBLIC_URL'),

  /** The app's own database: the same URL and token the app uses. */
  database: { url: required('TURSO_DATABASE_URL'), authToken: optional('TURSO_AUTH_TOKEN') },

  meta: {
    appSecret: optional('META_APP_SECRET'),
    verifyToken: optional('META_VERIFY_TOKEN'),
    graphUrl: (optional('META_GRAPH_URL') ?? 'https://graph.facebook.com').replace(/\/$/, ''),
    version: optional('META_GRAPH_VERSION') ?? 'v23.0',
  },
  whatsapp: { token: optional('WHATSAPP_TOKEN'), phoneNumberId: optional('WHATSAPP_PHONE_NUMBER_ID') },
  /** A Facebook Page's access token: Messenger, and Instagram when the account is linked to the page. */
  messenger: { pageToken: optional('MESSENGER_PAGE_TOKEN') },
  instagram: { pageToken: optional('INSTAGRAM_PAGE_TOKEN') ?? optional('MESSENGER_PAGE_TOKEN'), accountId: optional('INSTAGRAM_ACCOUNT_ID') },
  telegram: {
    token: optional('TELEGRAM_BOT_TOKEN'),
    secret: optional('TELEGRAM_WEBHOOK_SECRET'),
    apiUrl: (optional('TELEGRAM_API_URL') ?? 'https://api.telegram.org').replace(/\/$/, ''),
  },
  resend: {
    apiKey: optional('RESEND_API_KEY'),
    webhookSecret: optional('RESEND_WEBHOOK_SECRET'),
    apiUrl: (optional('RESEND_API_URL') ?? 'https://api.resend.com').replace(/\/$/, ''),
  },

  /** The bot's AI: the gateway's own key, because it answers without anyone signed in to the app. */
  bot: {
    provider: (optional('BOT_PROVIDER') ?? (optional('OPENAI_API_KEY') && !optional('ANTHROPIC_API_KEY') ? 'openai' : 'anthropic')) as 'anthropic' | 'openai',
    model: optional('BOT_MODEL'),
    anthropicKey: optional('ANTHROPIC_API_KEY'),
    openaiKey: optional('OPENAI_API_KEY'),
    openaiUrl: (optional('OPENAI_BASE_URL') ?? 'https://api.openai.com/v1').replace(/\/$/, ''),
    /** Seconds the bot waits after a message, so a customer who sends several short messages gets one answer. */
    debounceSeconds: Number(optional('BOT_DEBOUNCE_SECONDS') ?? 4),
  },
}

/** Channels whose credentials are set. */
export function configuredChannels(): Channel[] {
  const channels: Channel[] = []
  if (config.resend.apiKey && config.resend.webhookSecret) channels.push('email')
  if (config.whatsapp.token && config.whatsapp.phoneNumberId && config.meta.appSecret) channels.push('whatsapp')
  if (config.telegram.token && config.telegram.secret) channels.push('telegram')
  if (config.instagram.pageToken && config.instagram.accountId && config.meta.appSecret) channels.push('instagram')
  if (config.messenger.pageToken && config.meta.appSecret) channels.push('messenger')
  return channels
}

/** The bot's model, or null when the gateway has no AI key. */
export function botModel(): string | null {
  if (config.bot.provider === 'openai') return config.bot.openaiKey ? config.bot.model : null
  return config.bot.anthropicKey ? (config.bot.model ?? 'claude-opus-5-5') : null
}

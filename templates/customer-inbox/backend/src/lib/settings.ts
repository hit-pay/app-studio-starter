import { HttpError } from './app.ts'
import { db, type Statement } from './db.ts'
import type { Host } from './host.ts'
import { CHANNELS, type Channel } from './inbox.ts'
import { listIntegrations } from './integrations.ts'
import type { RoleTitle, User } from './types.ts'

/** Roles that send campaigns, manage contacts and change settings. Everyone can work the inbox. */
export const MANAGERS: RoleTitle[] = ['Owner', 'Admin', 'Manager']

export const AI_PROVIDERS = ['anthropic', 'openai'] as const
export type AiProvider = (typeof AI_PROVIDERS)[number]

export type Settings = {
  /** Email: the name and address emails are sent from, e.g. "Kopi Kita" <hello@kopikita.com>. */
  fromName: string | null
  fromAddress: string | null
  signature: string | null
  /** The AI companion's provider and model: the business's own account, connected as an integration. */
  aiProvider: AiProvider | null
  aiModel: string | null
  /** What the AI and the bot should know: products, policies, opening hours, tone. */
  businessNotes: string | null
  /** Channels the bot answers on. */
  botChannels: Channel[]
  botInstructions: string | null
}

/** What the gateway reports about itself: when it was last alive, which channels it has, and the bot's model. */
export type GatewayState = { seenAt: string | null; online: boolean; channels: Channel[]; bot: string | null }

/** The gateway writes a heartbeat this often; twice as long without one means it is offline. */
const GATEWAY_HEARTBEAT_SECONDS = 30

export function isManager(user: User): boolean {
  return (MANAGERS as readonly string[]).includes(user.role?.title ?? '')
}

export function displayName(user: User): string {
  return user.name?.trim() || user.email
}

type Row = Record<string, unknown>

export async function readSetting(key: string): Promise<string | null> {
  const result = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: [key] })
  const row = result.rows[0] as Row | undefined
  return row ? String(row.value) : null
}

export function writeSetting(key: string, value: string | null): Statement {
  return value === null
    ? { sql: 'DELETE FROM settings WHERE key = ?', args: [key] }
    : { sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', args: [key, value] }
}

function channelList(value: string | undefined): Channel[] {
  return (value ?? '').split(',').filter((item): item is Channel => (CHANNELS as readonly string[]).includes(item))
}

export async function readSettings(): Promise<Settings> {
  const result = await db.execute('SELECT key, value FROM settings')
  const values = new Map(result.rows.map((row) => [String(row.key), String(row.value)]))
  const provider = values.get('ai_provider')
  return {
    fromName: values.get('from_name') ?? null,
    fromAddress: values.get('from_address') ?? null,
    signature: values.get('signature') ?? null,
    aiProvider: (AI_PROVIDERS as readonly string[]).includes(provider ?? '') ? (provider as AiProvider) : null,
    aiModel: values.get('ai_model') ?? null,
    businessNotes: values.get('business_notes') ?? null,
    botChannels: channelList(values.get('bot_channels')),
    botInstructions: values.get('bot_instructions') ?? null,
  }
}

export async function readGateway(): Promise<GatewayState> {
  const result = await db.execute("SELECT key, value FROM settings WHERE key IN ('gateway_seen_at', 'gateway_channels', 'gateway_bot')")
  const values = new Map(result.rows.map((row) => [String(row.key), String(row.value)]))
  const seenAt = values.get('gateway_seen_at') ?? null
  return {
    seenAt,
    online: seenAt !== null && Date.now() - Date.parse(seenAt) < GATEWAY_HEARTBEAT_SECONDS * 2 * 1000 + 15_000,
    channels: channelList(values.get('gateway_channels')),
    bot: values.get('gateway_bot') ?? null,
  }
}

/** 400 when email cannot be sent yet. */
export function requireSender(settings: Settings): void {
  if (!settings.fromAddress) throw new HttpError(400, 'Set the address emails are sent from in Settings first.')
}

/**
 * Whether the owner allowed `key` for this app and it is connected. A route checks this before calling the
 * integration, so the page can show "Waiting for access" instead of an error.
 */
export async function integrationReady(host: Host, key: string): Promise<boolean> {
  const { integrations } = await listIntegrations(host)
  const integration = integrations.find((item) => item.key === key)
  return integration?.status === 'granted' && integration.connected && !integration.needs_reconnect
}

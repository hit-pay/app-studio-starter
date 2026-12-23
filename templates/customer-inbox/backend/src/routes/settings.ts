import { HttpError, json, route } from '../lib/app.ts'
import { db } from '../lib/db.ts'
import type { Host } from '../lib/host.ts'
import { CHANNELS, normalizeAddress, type Channel } from '../lib/inbox.ts'
import { listIntegrations } from '../lib/integrations.ts'
import { AI_PROVIDERS, MANAGE, readGateway, readSettings, writeSetting, type AiProvider } from '../lib/settings.ts'
import { jsonBody, oneOf, optionalString } from '../lib/validate.ts'

export type IntegrationState = 'ready' | 'waiting'

/** Integrations the app itself uses: the AI companion's provider, and HitPay to import customers. */
export type Integrations = { anthropic: IntegrationState; openai: IntegrationState; hitpay: IntegrationState }

async function integrationStates(host: Host): Promise<Integrations> {
  const { integrations } = await listIntegrations(host)
  const state = (key: string): IntegrationState => {
    const integration = integrations.find((item) => item.key === key)
    return integration?.status === 'granted' && integration.connected && !integration.needs_reconnect ? 'ready' : 'waiting'
  }
  return { anthropic: state('anthropic'), openai: state('openai'), hitpay: state('hitpay') }
}

/** /api/settings: settings, the gateway's state and the app's integrations (anyone); changes (PUT, managers). */
export const settings = {
  GET: route(async (c) => json({ settings: await readSettings(), gateway: await readGateway(), integrations: await integrationStates(c.host) })),

  PUT: route(
    async (c) => {
      const body = await jsonBody(c.req)
      const fromName = optionalString(body.fromName, 'Sender name', 100)
      const fromInput = optionalString(body.fromAddress, 'Sending address', 320)
      const fromAddress = fromInput ? normalizeAddress(fromInput) : null
      if (fromInput && !fromAddress) throw new HttpError(400, 'The sending address must be an email address.')
      const signature = optionalString(body.signature, 'Signature', 2000)
      const aiProvider = body.aiProvider == null || body.aiProvider === '' ? null : oneOf(body.aiProvider, 'AI provider', AI_PROVIDERS)
      const aiModel = aiProvider ? optionalString(body.aiModel, 'AI model', 100) : null
      const businessNotes = optionalString(body.businessNotes, 'Notes for the AI', 8000)
      if (!Array.isArray(body.botChannels ?? [])) throw new HttpError(400, 'Bot channels must be a list.')
      const botChannels = [...new Set(((body.botChannels ?? []) as unknown[]).map((value) => oneOf(value, 'Bot channel', CHANNELS)))] as Channel[]
      const botInstructions = optionalString(body.botInstructions, 'Bot instructions', 4000)

      await db.batch([
        writeSetting('from_name', fromName),
        writeSetting('from_address', fromAddress),
        writeSetting('signature', signature),
        writeSetting('ai_provider', aiProvider as AiProvider | null),
        writeSetting('ai_model', aiModel),
        writeSetting('business_notes', businessNotes),
        writeSetting('bot_channels', botChannels.length ? botChannels.join(',') : null),
        writeSetting('bot_instructions', botInstructions),
      ])
      return json({ settings: await readSettings(), gateway: await readGateway(), integrations: await integrationStates(c.host) })
    },
    { permission: MANAGE },
  ),
}

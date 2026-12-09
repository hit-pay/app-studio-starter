import Anthropic from '@anthropic-ai/sdk'

import { HttpError } from './app.ts'
import type { Host } from './host.ts'
import { IntegrationError, nangoRequest, type NangoRequest } from './integrations.ts'
import { integrationReady, type AiProvider, type Settings } from './settings.ts'

// The AI companion runs on the business's own Claude or OpenAI account, connected as an integration: the app never
// sees the key, and the business pays its provider directly. Every request goes through Nango like any other
// integration (the published app cannot reach the internet itself).
//
// What the companion writes is always a draft a person reads and sends. The prompts are in prompts.ts. The bot that
// answers customers directly runs in the gateway, on the gateway's own key.

export const AI_TITLE: Record<AiProvider, string> = { anthropic: 'Claude', openai: 'OpenAI' }

/** Claude models the business can choose. Claude Opus 5.5 is the default; the others cost less per email. */
export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', name: 'Claude Opus 5.5' },
  { id: 'claude-sonnet-5-5', name: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', name: 'Claude Haiku 5.5' },
] as const

export type AiModel = { id: string; name: string }

export type Ask = {
  system: string
  prompt: string
  /** A JSON schema the answer must follow; the answer is then JSON text. */
  schema?: Record<string, unknown>
}

/**
 * The longest answer a draft may be. Emails are short; the limit leaves room for the model's thinking. The answer
 * must come back within the app's 30-second request limit, which is also why requests run at low effort.
 */
const MAX_TOKENS = 8000

/** The provider and model to use, or 409 when no AI is set up or its integration is not allowed yet. */
export async function aiConfig(host: Host, settings: Settings): Promise<{ provider: AiProvider; model: string }> {
  const provider = settings.aiProvider
  if (!provider) throw new HttpError(409, 'Choose an AI provider in Settings to use the AI companion.')
  if (!(await integrationReady(host, provider))) {
    throw new HttpError(409, `Waiting for access to ${AI_TITLE[provider]}. The business owner can allow it for this app in App Studio.`)
  }
  const model = settings.aiModel || (provider === 'anthropic' ? CLAUDE_MODELS[0].id : null)
  if (!model) throw new HttpError(409, `Choose an ${AI_TITLE[provider]} model in Settings to use the AI companion.`)
  return { provider, model }
}

/** Asks the business's AI and returns its text answer. */
export async function ask(host: Host, settings: Settings, request: Ask): Promise<string> {
  const { provider, model } = await aiConfig(host, settings)
  return provider === 'anthropic' ? askClaude(host, model, request) : askOpenAI(host, model, request)
}

/** Models the business can choose for a provider. OpenAI's come from the account, so they need its integration. */
export async function listModels(host: Host, provider: AiProvider): Promise<AiModel[]> {
  if (provider === 'anthropic') return CLAUDE_MODELS.map((model) => ({ ...model }))
  if (!(await integrationReady(host, 'openai'))) throw new HttpError(409, 'Waiting for access to OpenAI. The business owner can allow it for this app in App Studio.')
  const response = await openai<{ data?: { id: string }[] }>(host, { method: 'GET', path: '/v1/models' })
  return (response.data ?? [])
    .map((model) => model.id)
    .filter((id) => /^(gpt-|o\d|chatgpt-)/.test(id) && !/(audio|realtime|transcribe|tts|image|embedding|search|instruct|moderation|codex)/.test(id))
    .sort((a, b) => b.localeCompare(a))
    .map((id) => ({ id, name: id }))
}

// Claude --------------------------------------------------------------------------------------------------------

/**
 * The Anthropic SDK, sending its requests through the business's Claude integration instead of the network: Nango
 * adds the API key and the API version. Headers the SDK sets are not forwarded, so beta features are unavailable.
 */
function claude(host: Host): Anthropic {
  const viaNango = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : String(input))
    const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase() as NangoRequest['method']
    const body = typeof init?.body === 'string' && init.body ? (JSON.parse(init.body) as unknown) : undefined
    const query = Object.fromEntries(url.searchParams)
    try {
      const response = await nangoRequest(host, { integration: 'anthropic', method, path: url.pathname, ...(url.search ? { query } : {}), ...(body === undefined ? {} : { body }) })
      if (!response) throw new HttpError(409, 'Waiting for access to Claude. The business owner can allow it for this app in App Studio.')
      return Response.json(response.body, { status: response.status })
    } catch (error) {
      // The SDK turns the status and body into its typed errors.
      if (error instanceof IntegrationError) return Response.json(error.body ?? {}, { status: error.status >= 400 ? error.status : 502 })
      throw error
    }
  }
  // The key is a placeholder: Nango replaces the credentials. Nango already retries, so the SDK does not.
  return new Anthropic({ apiKey: 'set-by-nango', fetch: viaNango, maxRetries: 0 })
}

async function askClaude(host: Host, model: string, request: Ask): Promise<string> {
  let message: Anthropic.Message
  try {
    message = await claude(host).messages.create({
      model,
      max_tokens: MAX_TOKENS,
      system: request.system,
      messages: [{ role: 'user', content: request.prompt }],
      output_config: { effort: 'low', ...(request.schema ? { format: { type: 'json_schema', schema: request.schema } } : {}) },
    })
  } catch (error) {
    if (error instanceof Anthropic.AuthenticationError || error instanceof Anthropic.PermissionDeniedError) {
      throw new HttpError(502, 'Claude refused the connection. The business owner can reconnect Claude for this app in App Studio.')
    }
    if (error instanceof Anthropic.RateLimitError) throw new HttpError(429, 'Claude is busy or the account reached its limit. Try again in a minute.')
    if (error instanceof Anthropic.NotFoundError) throw new HttpError(502, `Claude does not offer the model ${model}. Choose another one in Settings.`)
    if (error instanceof Anthropic.APIError) throw new HttpError(502, `Claude: ${error.message}`)
    throw error
  }
  if (message.stop_reason === 'refusal') throw new HttpError(422, 'Claude declined to write this. Try different instructions.')
  if (message.stop_reason === 'max_tokens') throw new HttpError(422, 'The answer was too long. Ask for something shorter.')
  return message.content
    .flatMap((block) => (block.type === 'text' ? [block.text] : []))
    .join('')
    .trim()
}

// OpenAI --------------------------------------------------------------------------------------------------------

async function openai<T>(host: Host, request: Omit<NangoRequest, 'integration'>): Promise<T> {
  try {
    const response = await nangoRequest<T>(host, { ...request, integration: 'openai' })
    if (!response) throw new HttpError(409, 'Waiting for access to OpenAI. The business owner can allow it for this app in App Studio.')
    return response.body
  } catch (error) {
    if (!(error instanceof IntegrationError)) throw error
    if (error.status === 401 || error.status === 403) throw new HttpError(502, 'OpenAI refused the connection. The business owner can reconnect OpenAI for this app in App Studio.')
    if (error.status === 429) throw new HttpError(429, 'OpenAI is busy or the account reached its limit. Try again in a minute.')
    const body = error.body as { error?: { message?: string } } | null
    throw new HttpError(502, `OpenAI: ${body?.error?.message ?? error.message}`)
  }
}

type ChatCompletion = { choices?: { finish_reason?: string; message?: { content?: string | null; refusal?: string | null } }[] }

async function askOpenAI(host: Host, model: string, request: Ask): Promise<string> {
  const completion = await openai<ChatCompletion>(host, {
    method: 'POST',
    path: '/v1/chat/completions',
    body: {
      model,
      messages: [
        { role: 'system', content: request.system },
        { role: 'user', content: request.prompt },
      ],
      max_completion_tokens: MAX_TOKENS,
      ...(request.schema ? { response_format: { type: 'json_schema', json_schema: { name: 'answer', strict: true, schema: request.schema } } } : {}),
    },
  })
  const choice = completion.choices?.[0]
  if (choice?.message?.refusal) throw new HttpError(422, 'OpenAI declined to write this. Try different instructions.')
  if (choice?.finish_reason === 'length') throw new HttpError(422, 'The answer was too long. Ask for something shorter.')
  return (choice?.message?.content ?? '').trim()
}

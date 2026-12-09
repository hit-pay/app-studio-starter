import Anthropic from '@anthropic-ai/sdk'
import type { Row } from '@libsql/client/web'

import { previewOf, replySubject, withoutQuote, withSignature, type Channel } from '../../backend/src/lib/inbox.ts'
import { BOT_SCHEMA, botTask, parseBotDecision, systemPrompt, threadPrompt, type BotDecision, type ThreadMessage } from '../../backend/src/lib/prompts.ts'
import { botModel, config } from './config.ts'
import { db, readSettings } from './db.ts'

// The bot answers customers within seconds of their message, on the channels the business turned it on for in the
// app's Settings. It answers what the business notes cover and hands everything else to a person: the conversation
// then shows in the inbox as handed over, with the reason, and the bot stays quiet in it until it is done.
//
// It waits BOT_DEBOUNCE_SECONDS after a message, and answers only a conversation's latest message, so a customer who
// sends three short messages gets one answer. Its answer goes into the outbox like any other reply.

const CLAIM_STALE_MS = 2 * 60_000
const MAX_TOKENS = 8000

type Pending = { id: string; rowid: number; conversationId: string; channel: Channel }

async function claim(now: number): Promise<Pending[]> {
  const rows = await db.execute({
    sql: `UPDATE messages SET bot_state = 'working', claimed_at = ?
          WHERE id IN (
            SELECT id FROM messages
            WHERE direction = 'in' AND ((bot_state = 'pending' AND created_at <= ?) OR (bot_state = 'working' AND claimed_at < ?))
            ORDER BY rowid LIMIT 10
          )
          RETURNING id, rowid, conversation_id, channel`,
    args: [new Date(now).toISOString(), new Date(now - config.bot.debounceSeconds * 1000).toISOString(), new Date(now - CLAIM_STALE_MS).toISOString()],
  })
  return rows.map((row: Row) => ({ id: String(row.id), rowid: Number(row.rowid), conversationId: String(row.conversation_id), channel: String(row.channel) as Channel }))
}

async function finish(id: string, state: 'done' | 'skipped' | 'failed'): Promise<void> {
  await db.execute({ sql: "UPDATE messages SET bot_state = ?, claimed_at = NULL WHERE id = ? AND bot_state = 'working'", args: [state, id] })
}

/** Why the bot should stay quiet for this message, or null when it should answer. */
async function reasonToSkip(message: Pending, channels: Channel[]): Promise<string | null> {
  if (!channels.includes(message.channel)) return 'off for this channel'
  const rows = await db.execute({ sql: 'SELECT bot_active FROM conversations WHERE id = ?', args: [message.conversationId] })
  if (Number(rows[0]?.bot_active ?? 0) !== 1) return 'a person has the conversation'
  // Anything stored in the conversation after this message (a newer message from the customer, which gets the answer
  // instead, or a reply) means it needs no answer. The order the rows were stored in decides, not the channels'
  // times: those come in whole seconds, and our own replies are stamped to the millisecond.
  const later = await db.execute({ sql: 'SELECT 1 FROM messages WHERE conversation_id = ? AND rowid > ? LIMIT 1', args: [message.conversationId, message.rowid] })
  return later.length ? 'a newer message' : null
}

async function thread(conversationId: string, channel: Channel): Promise<{ prompt: string; contact: string; contactName: string | null; subject: string | null }> {
  const [conversation] = await db.execute({ sql: 'SELECT contact_id, contact_name, subject FROM conversations WHERE id = ?', args: [conversationId] })
  const rows = await db.execute({ sql: 'SELECT author, author_name, text_body, subject, created_at FROM messages WHERE conversation_id = ? ORDER BY created_at, rowid', args: [conversationId] })
  const contactName = conversation?.contact_name == null ? null : String(conversation.contact_name)
  const messages: ThreadMessage[] = rows
    .filter((row) => row.text_body != null && String(row.text_body).trim())
    .map((row) => ({
      author: String(row.author) as ThreadMessage['author'],
      name: row.author === 'customer' ? contactName : row.author_name == null ? null : String(row.author_name),
      at: String(row.created_at),
      subject: channel === 'email' && row.subject != null ? String(row.subject) : null,
      text: withoutQuote(String(row.text_body)),
    }))
  return { prompt: threadPrompt(channel, messages), contact: String(conversation?.contact_id ?? ''), contactName, subject: conversation?.subject == null ? null : String(conversation.subject) }
}

/** Asks the gateway's AI what to do. A refusal hands the conversation to a person rather than guessing. */
async function decide(system: string, prompt: string, model: string): Promise<BotDecision> {
  if (config.bot.provider === 'openai') {
    const response = await fetch(`${config.bot.openaiUrl}/chat/completions`, {
      method: 'POST',
      headers: { authorization: `Bearer ${config.bot.openaiKey}`, 'content-type': 'application/json' },
      signal: AbortSignal.timeout(60_000),
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: prompt },
        ],
        max_completion_tokens: MAX_TOKENS,
        response_format: { type: 'json_schema', json_schema: { name: 'decision', strict: true, schema: BOT_SCHEMA } },
      }),
    })
    if (!response.ok) throw new Error(`OpenAI answered HTTP ${response.status}: ${(await response.text()).slice(0, 300)}`)
    const body = (await response.json()) as { choices?: { message?: { content?: string | null; refusal?: string | null } }[] }
    const choice = body.choices?.[0]?.message
    if (choice?.refusal) return { action: 'handoff', reply: '', reason: 'The AI declined to answer this message.' }
    const decision = parseBotDecision(choice?.content ?? '')
    if (!decision) throw new Error('OpenAI answered in an unexpected form.')
    return decision
  }

  // Server-side fallbacks: when a request is declined, the API retries it on a fallback model it picks by the kind of
  // refusal, inside the same call.
  const client = new Anthropic({ apiKey: config.bot.anthropicKey, timeout: 60_000 })
  const message = await client.beta.messages.create({
    model,
    max_tokens: MAX_TOKENS,
    system,
    messages: [{ role: 'user', content: prompt }],
    output_config: { effort: 'low', format: { type: 'json_schema', schema: BOT_SCHEMA } },
    betas: ['server-side-fallback-2026-07-01'],
    fallbacks: 'default',
  })
  if (message.stop_reason === 'refusal') return { action: 'handoff', reply: '', reason: 'The AI declined to answer this message.' }
  const text = message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('')
  const decision = parseBotDecision(text)
  if (!decision) throw new Error(`Claude answered in an unexpected form (stop reason ${message.stop_reason}).`)
  return decision
}

async function answer(message: Pending, settings: Map<string, string>, model: string): Promise<void> {
  const { prompt, contact, contactName, subject } = await thread(message.conversationId, message.channel)
  const business = { name: settings.get('from_name') ?? null, notes: settings.get('business_notes') ?? null }
  const decision = await decide(systemPrompt(business, botTask(message.channel, settings.get('bot_instructions') ?? null)), prompt, model)

  // A person may have taken the conversation while the AI was thinking.
  const [conversation] = await db.execute({ sql: 'SELECT bot_active FROM conversations WHERE id = ?', args: [message.conversationId] })
  if (Number(conversation?.bot_active ?? 0) !== 1) return finish(message.id, 'skipped')

  const at = new Date().toISOString()
  const reply = decision.reply.trim()
  const text = reply && message.channel === 'email' ? withSignature(reply, settings.get('signature') ?? null) : reply
  const statements = []
  if (text) {
    statements.push({
      sql: `INSERT INTO messages (id, channel, direction, author, author_name, conversation_id, recipient, recipient_name, subject, text_body, status, created_at)
            VALUES (?, ?, 'out', 'bot', 'Bot', ?, ?, ?, ?, ?, 'queued', ?)`,
      args: [crypto.randomUUID(), message.channel, message.conversationId, contact, contactName, message.channel === 'email' ? replySubject(subject) : null, text, at],
    })
  }
  statements.push(
    decision.action === 'handoff'
      ? {
          sql: `UPDATE conversations SET bot_active = 0, handoff_reason = ?, unread = 1, status = 'open',
                  message_count = message_count + ?, preview = coalesce(?, preview), last_message_at = CASE WHEN ? THEN ? ELSE last_message_at END,
                  last_direction = CASE WHEN ? THEN 'out' ELSE last_direction END
                WHERE id = ?`,
          args: [decision.reason || 'The bot could not answer.', text ? 1 : 0, previewOf(text), text ? 1 : 0, at, text ? 1 : 0, message.conversationId],
        }
      : {
          sql: "UPDATE conversations SET message_count = message_count + 1, preview = ?, last_message_at = ?, last_direction = 'out' WHERE id = ?",
          args: [previewOf(text), at, message.conversationId],
        },
    { sql: "UPDATE messages SET bot_state = 'done', claimed_at = NULL WHERE id = ?", args: [message.id] },
  )
  if (decision.action === 'reply' && !text) return finish(message.id, 'skipped')
  await db.batch(statements)
}

/** Answers what is due. Returns how many messages it looked at. */
export async function answerDue(now = Date.now()): Promise<number> {
  const due = await claim(now)
  if (due.length === 0) return 0
  const settings = await readSettings()
  const channels = (settings.get('bot_channels') ?? '').split(',').filter(Boolean) as Channel[]
  const model = botModel()
  for (const message of due) {
    try {
      const skip = !model ? 'no AI key in the gateway' : await reasonToSkip(message, channels)
      if (skip) {
        await finish(message.id, 'skipped')
        continue
      }
      await answer(message, settings, model!)
    } catch (error) {
      console.error(`The bot could not answer message ${message.id}: ${error instanceof Error ? error.message : String(error)}`)
      await finish(message.id, 'failed')
    }
  }
  return due.length
}

import { HttpError, json, route } from '../lib/app.ts'
import { ask, listModels } from '../lib/ai.ts'
import { db } from '../lib/db.ts'
import { withoutQuote } from '../lib/inbox.ts'
import { CAMPAIGN_SCHEMA, lengthHint, parseCampaign, systemPrompt, threadPrompt, type Business } from '../lib/prompts.ts'
import { AI_PROVIDERS, MANAGE, readSettings, type Settings } from '../lib/settings.ts'
import { jsonBody, oneOf, optionalString, requiredString } from '../lib/validate.ts'
import { conversationMessages, findConversation, type Conversation } from './conversations.ts'

// The AI companion for staff: a summary of a conversation, a reply draft, and campaign copy. It writes drafts only; a
// person reads, edits and sends them. It runs on the business's own Claude or OpenAI account (lib/ai.ts).

function business(settings: Settings): Business {
  return { name: settings.fromName, notes: settings.businessNotes }
}

async function threadOf(found: Conversation): Promise<string> {
  const messages = await conversationMessages(found.id)
  return threadPrompt(
    found.channel,
    messages
      .filter((message) => message.text)
      .map((message) => ({
        author: message.author,
        name: message.author === 'customer' ? found.contactName : message.authorName,
        at: message.createdAt,
        subject: message.channel === 'email' ? message.subject : null,
        text: withoutQuote(message.text ?? ''),
      })),
  )
}

/** /api/ai/summary: a short summary of a conversation, kept until a new message comes in. */
export const summary = {
  POST: route(async (c) => {
    const body = await jsonBody(c.req)
    const found = await findConversation(requiredString(body.conversationId, 'Conversation', 100))
    if (found.summary && body.refresh !== true) return json({ summary: found.summary })

    const settings = await readSettings()
    const text = await ask(c.host, settings, {
      system: systemPrompt(
        business(settings),
        'Summarize the conversation for a team member who has not read it: in two or three short sentences, what the customer wants and what has been answered, then one line starting with "Next:" saying what the team should do. Write in the language the customer writes in.',
      ),
      prompt: await threadOf(found),
    })
    if (!text) throw new HttpError(502, 'The AI gave an empty answer. Try again.')
    await db.execute({ sql: 'UPDATE conversations SET summary = ? WHERE id = ?', args: [text, found.id] })
    return json({ summary: text })
  }),
}

/** /api/ai/reply: a reply draft for a conversation, following the person's instruction, or improving their draft. */
export const replyDraft = {
  POST: route(async (c) => {
    const body = await jsonBody(c.req)
    const found = await findConversation(requiredString(body.conversationId, 'Conversation', 100))
    const instruction = optionalString(body.instruction, 'Instruction', 2000)
    const draft = optionalString(body.draft, 'Draft', 20_000)
    const settings = await readSettings()

    const task = draft
      ? "Improve the team's reply draft below for the customer's latest message: keep its meaning and facts, fix mistakes, and make it clear and friendly."
      : "Write the team's reply to the customer's latest message."
    const text = await ask(c.host, settings, {
      system: systemPrompt(
        business(settings),
        `${task} Answer with the reply text only. ${lengthHint(found.channel)} Where a fact is missing, write a placeholder in square brackets, such as [delivery date], for the team to fill in. Write in the language the customer writes in.`,
      ),
      prompt: [await threadOf(found), draft ? `The team's draft:\n<draft>\n${draft}\n</draft>` : '', instruction ? `The team member's instruction: ${instruction}` : '']
        .filter(Boolean)
        .join('\n\n'),
    })
    if (!text) throw new HttpError(502, 'The AI gave an empty answer. Try again.')
    return json({ body: text })
  }),
}

/** /api/ai/campaign: a subject and body for a campaign from a brief, or a rewrite of the current one. */
export const campaignDraft = {
  POST: route(
    async (c) => {
      const body = await jsonBody(c.req)
      const brief = requiredString(body.brief, 'What the email is about', 4000)
      const subject = optionalString(body.subject, 'Subject', 200)
      const current = optionalString(body.body, 'Message', 50_000)
      const settings = await readSettings()

      const text = await ask(c.host, settings, {
        system: systemPrompt(
          business(settings),
          'Write a marketing email the business sends to its customers. Keep it short: a clear subject under 60 characters, a friendly opening, the offer or news, and one clear next step. Start the body with a greeting that uses {{name|there}} for the customer\'s first name (translate the fallback "there" when writing in another language). Do not add a signature or an unsubscribe line: the app adds both. Write in the language of the brief.',
        ),
        prompt: [`What the email is about: ${brief}`, current ? `The current draft to rewrite:\n<draft>\nSubject: ${subject ?? ''}\n\n${current}\n</draft>` : '']
          .filter(Boolean)
          .join('\n\n'),
        schema: CAMPAIGN_SCHEMA,
      })
      const parsed = parseCampaign(text)
      if (!parsed) throw new HttpError(502, 'The AI answered in an unexpected form. Try again.')
      return json(parsed)
    },
    { permission: MANAGE },
  ),
}

/** /api/ai/models: the models the business can choose for a provider. */
export const models = {
  GET: route(
    async (c) => {
      const provider = oneOf(c.query.get('provider'), 'Provider', AI_PROVIDERS)
      return json(await listModels(c.host, provider))
    },
    { permission: MANAGE },
  ),
}

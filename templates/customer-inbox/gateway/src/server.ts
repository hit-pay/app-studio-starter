import { randomBytes } from 'node:crypto'

import { answerDue } from './bot.ts'
import { ChannelError } from './channels/http.ts'
import { parseMeta, profileName, type MetaEvent } from './channels/meta.ts'
import { attachmentUrl, emailStatus, receivedEmail, type ResendEvent } from './channels/resend.ts'
import { parseTelegram, type TelegramUpdate } from './channels/telegram.ts'
import { botModel, config, configuredChannels } from './config.ts'
import { checkSchema, db, readSettings, writeSetting } from './db.ts'
import { sendDue } from './sender.ts'
import { verifyLink, verifyMeta, verifySvix, verifyTelegram } from './signatures.ts'
import { knownInbound, markReadUntil, receive, updateStatus } from './store.ts'

// The gateway: our own service next to the App Studio app. It receives every channel's webhooks and writes them into
// the app's database, runs the bot, and sends the outbox. The app never calls it; they share only the database.
//
//   GET  /health                               the gateway is up
//   GET  /webhooks/meta                         Meta's subscription check (hub.challenge)
//   POST /webhooks/meta                         WhatsApp, Instagram and Messenger
//   POST /webhooks/telegram                     Telegram (setWebhook with secret_token)
//   POST /webhooks/resend                       Resend: received emails and delivery events
//   GET  /files/email/:emailId/:attachmentId    a received email's file, through a link the app signed

const HEARTBEAT_MS = 30_000
const TICK_MS = 1000

function text(status: number, body: string): Response {
  return new Response(body, { status, headers: { 'content-type': 'text/plain; charset=utf-8' } })
}

async function handleMetaEvent(event: MetaEvent): Promise<void> {
  if (event.kind === 'status') return updateStatus(event.channel, event.externalId, event.status, event.error)
  if (event.kind === 'read') return markReadUntil(event.channel, event.contactId, event.until)
  const inbound = event.inbound
  if (await knownInbound(inbound.channel, inbound.externalId)) return
  // Messenger and Instagram send only the user id: read the name once, for a new customer.
  if ((inbound.channel === 'messenger' || inbound.channel === 'instagram') && !inbound.contactName) {
    const [known] = await db.execute({ sql: 'SELECT contact_name FROM conversations WHERE channel = ? AND contact_id = ? AND contact_name IS NOT NULL LIMIT 1', args: [inbound.channel, inbound.contactId] })
    inbound.contactName = known ? String(known.contact_name) : await profileName(inbound.channel, inbound.contactId)
  }
  await receive(inbound)
}

async function meta(request: Request): Promise<Response> {
  const url = new URL(request.url)
  if (request.method === 'GET') {
    // Meta checks the webhook once when it is set up.
    if (url.searchParams.get('hub.mode') === 'subscribe' && config.meta.verifyToken && url.searchParams.get('hub.verify_token') === config.meta.verifyToken) {
      return text(200, url.searchParams.get('hub.challenge') ?? '')
    }
    return text(403, 'Forbidden')
  }
  if (!config.meta.appSecret) return text(404, 'Meta is not set up.')
  const raw = await request.text()
  if (!verifyMeta(raw, request.headers.get('x-hub-signature-256'), config.meta.appSecret)) return text(401, 'Bad signature')
  // Each event is stored before the answer, so a delivery Meta sees as successful is never lost. A failure answers
  // 500 and Meta delivers again; stored messages are skipped the second time.
  for (const event of parseMeta(JSON.parse(raw))) await handleMetaEvent(event)
  return text(200, 'OK')
}

async function telegram(request: Request): Promise<Response> {
  if (!config.telegram.secret) return text(404, 'Telegram is not set up.')
  if (!verifyTelegram(request.headers.get('x-telegram-bot-api-secret-token'), config.telegram.secret)) return text(401, 'Bad secret')
  const inbound = parseTelegram((await request.json()) as TelegramUpdate)
  if (inbound && !(await knownInbound('telegram', inbound.externalId))) await receive(inbound)
  return text(200, 'OK')
}

async function resend(request: Request): Promise<Response> {
  if (!config.resend.webhookSecret) return text(404, 'Email is not set up.')
  const raw = await request.text()
  if (!verifySvix(raw, request.headers, config.resend.webhookSecret)) return text(401, 'Bad signature')
  const event = JSON.parse(raw) as ResendEvent
  const emailId = event.data?.email_id
  if (!emailId) return text(200, 'OK')
  if (event.type === 'email.received') {
    if (!(await knownInbound('email', emailId))) await receive(await receivedEmail(emailId))
  } else {
    const status = emailStatus(event)
    if (status) await updateStatus('email', emailId, status.status, status.error)
  }
  return text(200, 'OK')
}

async function file(request: Request, emailId: string, attachmentId: string): Promise<Response> {
  const url = new URL(request.url)
  const settings = await readSettings()
  const secret = settings.get('gateway_link_secret')
  const path = `/files/email/${encodeURIComponent(emailId)}/${encodeURIComponent(attachmentId)}`
  if (!secret || !verifyLink(path, url.searchParams.get('expires'), url.searchParams.get('signature'), secret)) return text(403, 'This link expired. Open the file from the app again.')
  return Response.redirect(await attachmentUrl(emailId, attachmentId), 302)
}

/** Webhook handlers answer 500 on an unexpected error, so the channel delivers again later. */
function guarded(handler: (request: Request) => Promise<Response>) {
  return async (request: Request) => {
    try {
      return await handler(request)
    } catch (error) {
      if (error instanceof SyntaxError) return text(400, 'Bad JSON')
      console.error(`${new URL(request.url).pathname}: ${error instanceof Error ? error.stack : String(error)}`)
      return text(error instanceof ChannelError && error.permanent ? 422 : 500, 'Error')
    }
  }
}

/** Tells the app the gateway is alive, which channels and bot it has, and where its file links point. */
async function heartbeat(): Promise<void> {
  await db.batch([
    writeSetting('gateway_seen_at', new Date().toISOString()),
    writeSetting('gateway_channels', configuredChannels().join(',') || null),
    writeSetting('gateway_bot', botModel()),
    writeSetting('gateway_url', config.publicUrl),
    // The secret the app signs file links with: made once, then kept.
    { sql: "INSERT INTO settings (key, value) VALUES ('gateway_link_secret', ?) ON CONFLICT (key) DO NOTHING", args: [randomBytes(32).toString('base64url')] },
  ])
}

/** The outbox and the bot, every second, for as long as the gateway runs. */
async function work(): Promise<void> {
  let lastBeat = 0
  for (;;) {
    let busy = false
    try {
      if (Date.now() - lastBeat >= HEARTBEAT_MS) {
        await heartbeat()
        lastBeat = Date.now()
      }
      const [sentCount, answered] = await Promise.all([sendDue(), answerDue()])
      busy = sentCount > 0 || answered > 0
    } catch (error) {
      console.error(`Gateway work failed: ${error instanceof Error ? error.stack : String(error)}`)
    }
    // Straight on while there is more; otherwise wait a moment.
    if (!busy) await Bun.sleep(TICK_MS)
  }
}

await checkSchema()

const server = Bun.serve({
  port: config.port,
  routes: {
    '/health': () => Response.json({ ok: true, channels: configuredChannels(), bot: botModel() }),
    '/webhooks/meta': guarded(meta),
    '/webhooks/telegram': { POST: guarded(telegram) },
    '/webhooks/resend': { POST: guarded(resend) },
    '/files/email/:emailId/:attachmentId': { GET: guarded((request) => file(request, (request as Bun.BunRequest<'/files/email/:emailId/:attachmentId'>).params.emailId, (request as Bun.BunRequest<'/files/email/:emailId/:attachmentId'>).params.attachmentId)) },
  },
  fetch: () => text(404, 'Not found'),
})

console.log(`Gateway on http://localhost:${server.port} · channels: ${configuredChannels().join(', ') || 'none'} · bot: ${botModel() ?? 'off'}`)
void work()

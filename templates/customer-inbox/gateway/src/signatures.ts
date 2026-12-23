import { createHmac, timingSafeEqual } from 'node:crypto'

// Every webhook is checked before anything in it is trusted: a request without a valid signature is refused.

function equal(a: string, b: string): boolean {
  const left = Buffer.from(a)
  const right = Buffer.from(b)
  return left.length === right.length && timingSafeEqual(left, right)
}

/** Meta (WhatsApp, Instagram, Messenger): X-Hub-Signature-256 is `sha256=` and the HMAC of the raw body with the app secret. */
export function verifyMeta(rawBody: string, header: string | null, appSecret: string): boolean {
  if (!header?.startsWith('sha256=')) return false
  const expected = createHmac('sha256', appSecret).update(rawBody).digest('hex')
  return equal(header.slice(7), expected)
}

/** How far a Resend (Svix) timestamp may be from now. */
const SVIX_TOLERANCE_SECONDS = 5 * 60

/**
 * Resend signs webhooks with Svix: the signed content is `id.timestamp.body`, the key is the base64 part of the
 * `whsec_` secret, and svix-signature lists `v1,<base64 HMAC-SHA256>` entries separated by spaces.
 */
export function verifySvix(rawBody: string, headers: Headers, secret: string, now = Date.now()): boolean {
  const id = headers.get('svix-id')
  const timestamp = headers.get('svix-timestamp')
  const signatures = headers.get('svix-signature')
  if (!id || !timestamp || !signatures) return false
  if (Math.abs(now / 1000 - Number(timestamp)) > SVIX_TOLERANCE_SECONDS) return false
  const key = Buffer.from(secret.replace(/^whsec_/, ''), 'base64')
  const expected = createHmac('sha256', key).update(`${id}.${timestamp}.${rawBody}`).digest('base64')
  return signatures.split(' ').some((entry) => {
    const [version, signature] = entry.split(',')
    return version === 'v1' && signature !== undefined && equal(signature, expected)
  })
}

/** Telegram sends the secret given to setWebhook in X-Telegram-Bot-Api-Secret-Token. */
export function verifyTelegram(header: string | null, secret: string): boolean {
  return header !== null && equal(header, secret)
}

/** A file link the app signs (backend/src/routes/conversations.ts): HMAC of `path:expires`, base64url. */
export function verifyLink(path: string, expires: string | null, signature: string | null, secret: string): boolean {
  if (!expires || !signature || Number(expires) < Date.now() / 1000) return false
  const expected = createHmac('sha256', secret).update(`${path}:${expires}`).digest('base64url')
  return equal(signature, expected)
}

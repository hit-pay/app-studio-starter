// Calls to the channels' APIs. A ChannelError says whether trying again can help: a 4xx answer (bad number, closed
// reply window, revoked token) will not change, while a timeout, a 429 or a 5xx might.

export class ChannelError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
  ) {
    super(message)
  }
}

const TIMEOUT_MS = 20_000

export async function requestJson<T>(url: string, init: RequestInit & { label: string }): Promise<T> {
  let response: Response
  try {
    response = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch (error) {
    throw new ChannelError(`${init.label} did not answer: ${error instanceof Error ? error.message : String(error)}`, false)
  }
  const text = await response.text()
  let body: unknown = null
  try {
    body = text ? JSON.parse(text) : null
  } catch {
    body = text
  }
  if (!response.ok) {
    const permanent = response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429
    throw new ChannelError(`${init.label} answered HTTP ${response.status}: ${errorMessage(body)}`, permanent)
  }
  return body as T
}

function errorMessage(body: unknown): string {
  if (body && typeof body === 'object') {
    const value = body as { error?: { message?: string; error_user_msg?: string } | string; message?: string; description?: string }
    if (typeof value.error === 'object' && value.error) return value.error.error_user_msg ?? value.error.message ?? 'error'
    if (typeof value.error === 'string') return value.error
    return value.message ?? value.description ?? 'error'
  }
  return typeof body === 'string' && body ? body.slice(0, 300) : 'error'
}

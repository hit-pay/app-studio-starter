import { HttpError } from './errors.ts'
import { inStudio, STUDIO_API_URL } from './env.ts'
import { pretend } from './pretend.ts'
import type { Location, Staff } from './types.ts'

/** A service that the owner allowed this app to use. `hitpay` is the business itself, only to read. */
export type Service = { key: string; name: string; access: 'read' | 'write'; status: 'connected' | 'needs_sign_in' | 'removed' }

export type ServiceRequest = {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  /** The path in the service's own documentation, such as `/v1/products`. */
  path: string
  /** An array is sent once per item: name it `statuses[]` when the service expects that. */
  query?: Record<string, string | number | (string | number)[]>
  /** Sent as JSON. */
  body?: unknown
}

/** The service answered with an error. */
export class ServiceError extends HttpError {
  constructor(readonly service: string, readonly answered: number) {
    super(502, answered === 404 ? 'This was not found at the connected service.' : 'The connected service refused this. Try again later.')
  }
}

const KEEP_MS = 5 * 60_000
let places: { at: number; all: Location[] } | undefined

/** Studio, for one request: who can open the app, the business's places, and the connected services. */
export class Host {
  constructor(private readonly token: string) {}

  /** Everyone who can open this app. */
  async staff(): Promise<Staff[]> {
    return (await this.ask<{ data: Staff[] }>('GET', '/people')).data
  }

  async locations(): Promise<Location[]> {
    if (places && Date.now() - places.at < KEEP_MS) return places.all
    const found = await this.request<{ data?: { id: string; name: string | null }[] }>('hitpay', { path: '/v1/locations', query: { per_page: 100 } })
      .then((answer) => answer.data ?? [], () => null)
    const all = (found ?? []).map(({ id, name }) => ({ id, name: name?.trim() || 'Unnamed location' }))
    if (all.length === 0) all.push({ id: 'main', name: 'Main shop' })
    // What was not answered is asked again.
    if (found) places = { at: Date.now(), all }

    return all
  }

  /** The connected services that this app may use now. */
  async services(): Promise<Service[]> {
    return (await this.ask<{ data: Service[] }>('GET', '/services')).data
  }

  /** Whether a service can be used. Ask this first, and say in the page what to connect when it cannot. */
  async ready(key: string): Promise<boolean> {
    return (await this.services()).some((one) => one.key === key && one.status === 'connected')
  }

  /** Asks a service. Studio adds the sign-in: never send a key. A draft can only GET. */
  async request<T = unknown>(key: string, { method = 'GET', path, query, body }: ServiceRequest): Promise<T> {
    const texts = Object.entries(query ?? {}).map(([name, value]) => [name, Array.isArray(value) ? value.map(String) : String(value)])
    const answer = await this.ask<{ status: number; body: T }>('POST', `/services/${encodeURIComponent(key)}/request`, {
      method, path, query: Object.fromEntries(texts), ...(body === undefined ? {} : { body }),
    })
    if (answer.status >= 300) {
      // What it said can hold details that are not for everyone.
      console.error(`${key} answered ${answer.status} to ${method} ${path}`)
      throw new ServiceError(key, answer.status)
    }

    return answer.body
  }

  private async ask<T>(method: string, path: string, body?: unknown): Promise<T> {
    if (!inStudio) return pretend(path, body) as T
    const response = await fetch(`${STUDIO_API_URL}/v1/app${path}`, {
      method,
      headers: { authorization: `Bearer ${this.token}`, ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(40_000),
    }).catch(() => null)
    if (response?.ok) return (await response.json()) as T
    if (response?.status === 401) throw new HttpError(401, 'Your session has ended. Open the app again.')

    // These say what an admin can do about it.
    const said = ((await response?.json().catch(() => null)) as { error?: { message?: string } } | null)?.error?.message
    if (response && said && [400, 403, 409, 413, 429].includes(response.status)) throw new HttpError(response.status, said)
    throw new HttpError(502, 'Studio cannot be reached right now. Try again in a moment.')
  }
}

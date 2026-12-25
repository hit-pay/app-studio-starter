import type { BunRequest } from 'bun'

import { inStudio } from './env.ts'
import { HttpError } from './errors.ts'
import { Host } from './host.ts'
import { someone } from './pretend.ts'
import { may, type User } from './types.ts'

export { HttpError }

// The backend is Bun.serve's own router: src/index.ts maps each path to its handlers, and every handler is made with
// route(), which knows who is signed in, checks the permission, and turns errors into JSON the page can show.

/** A JSON response that carries its body's type, so the frontend's `call()` knows what it gets back. */
export type Json<T> = Response & { readonly __body?: T }

export function json<T>(data: T, status = 200): Json<T> {
  return Response.json(data, { status }) as Json<T>
}

/** What a handler gets: the request, its path params and query, who is signed in, and Studio. */
export type Context<Path extends string> = {
  req: BunRequest<Path>
  params: BunRequest<Path>['params']
  query: URLSearchParams
  user: User
  host: Host
}

/**
 * A handler of one route. Everyone who opens the app was given it by the owner. For what not all of them may do, pass a
 * `permission` that studio.json lists. Throw HttpError for a problem the user should see.
 */
export function route<Path extends string, R extends Response>(
  handle: (c: Context<Path>) => R | Promise<R>,
  { permission }: { permission?: string } = {},
): (req: BunRequest<Path>) => Promise<R> {
  return async (req) => {
    try {
      const user = userOf(req)
      if (permission) needs(user, permission)
      const host = new Host(req.headers.get('x-studio-app-token') ?? '')

      return await handle({ req, params: req.params, query: new URL(req.url).searchParams, user, host })
    } catch (error) {
      return errorResponse(error) as R
    }
  }
}

/**
 * A handler that anyone may call, without a sign-in: for a website of the business. Its path is below /api/public, and
 * `public` in studio.json offers it. It is closed until an admin opens it in Studio. Answer only with what a stranger may
 * know, and check everything that arrives.
 */
export function publicRoute<Path extends string, R extends Response>(
  handle: (c: Pick<Context<Path>, 'req' | 'params' | 'query'>) => R | Promise<R>,
): (req: BunRequest<Path>) => Promise<R> {
  return async (req) => {
    try {
      return await handle({ req, params: req.params, query: new URL(req.url).searchParams })
    } catch (error) {
      return errorResponse(error) as R
    }
  }
}

/** Refuses who was not given this permission. */
export function needs(user: User, permission: string): void {
  if (!may(user, permission)) throw new HttpError(403, 'Your role does not allow this. Ask the owner of the business.')
}

/** Studio signs people in and says who it is with each request. Only publicRoute() answers someone else. */
function userOf(req: Request): User {
  if (!inStudio) return someone
  const header = req.headers.get('x-studio-viewer')
  if (!header || !req.headers.has('x-studio-app-token')) throw new HttpError(401, 'Open this app from Studio.')

  return JSON.parse(Buffer.from(header, 'base64url').toString()) as User
}

function errorResponse(error: unknown): Response {
  if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status })
  console.error(error)

  return Response.json({ error: 'Something went wrong. Please try again.' }, { status: 500 })
}

/** For any /api path no route matches. */
export function notFound(): Response {
  return Response.json({ error: 'Not found.' }, { status: 404 })
}

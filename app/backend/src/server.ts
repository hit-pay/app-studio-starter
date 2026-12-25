import { join, normalize } from 'node:path'

import { routes } from './index.ts'
import { migrate } from './lib/db.ts'
import { inStudio, PORT } from './lib/env.ts'

// What `bun run start` runs, from dist/: the API of index.ts, the built pages, and index.html for every other address.
const pages = join(import.meta.dir, 'pages')
await migrate()

const server = Bun.serve({
  port: Number(PORT ?? 8080),
  hostname: inStudio ? '0.0.0.0' : '127.0.0.1',
  routes,
  async fetch(request) {
    const path = normalize(join(pages, decodeURIComponent(new URL(request.url).pathname)))
    const found = path.startsWith(`${pages}/`) && !path.endsWith('/') ? Bun.file(path) : null
    if (found && (await found.exists())) {
      // Built files have a hash in their name, so they never change.
      return new Response(found, { headers: path.startsWith(`${pages}/assets/`) ? { 'cache-control': 'public, max-age=31536000, immutable' } : {} })
    }

    return new Response(Bun.file(join(pages, 'index.html')), { headers: { 'cache-control': 'no-cache' } })
  },
})
console.info(`Ready on ${server.url}`)

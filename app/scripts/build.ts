// Makes dist/, which `bun run start` runs: `index.js` (the backend), `migrations/` and `pages/` (the frontend).
// With --types it only checks, which is faster.
import { cp, rm } from 'node:fs/promises'
import { join } from 'node:path'

import { problems } from './manifest.ts'

const root = join(import.meta.dir, '..')
const dist = join(root, 'dist')
const only = process.argv.includes('--types')

const wrong = problems(await Bun.file(join(root, 'studio.json')).json().catch(() => null))
if (wrong.length > 0) stop(`studio.json is not right:\n- ${wrong.join('\n- ')}`)

// The list of pages comes first: the types of the links are made from it.
const { Generator, getConfig } = await import('@tanstack/router-generator')
const frontend = join(root, 'frontend')
const { default: routes } = await import('../frontend/routes.config.ts')
await new Generator({ config: getConfig(routes, frontend), root: frontend }).run()

if (!only) await rm(dist, { recursive: true, force: true })
await Promise.all([
  run(['bunx', 'tsc', '--noEmit', '-p', 'backend']),
  run(['bunx', 'tsc', '--noEmit', '-p', 'frontend']),
  ...(only ? [] : [run(['bunx', '--bun', 'vite', 'build', '--logLevel', 'warn'], frontend), backend(), cp(join(root, 'backend/migrations'), join(dist, 'migrations'), { recursive: true })]),
])
console.log(only ? 'The types are right.' : 'Built.')

async function backend(): Promise<void> {
  const built = await Bun.build({ entrypoints: [join(root, 'backend/src/server.ts')], target: 'bun', minify: true, outdir: dist, naming: 'index.js' })
  if (!built.success) stop(built.logs.join('\n'))
}

async function run(command: string[], cwd = root): Promise<void> {
  const child = Bun.spawn(command, { cwd, stdout: 'pipe', stderr: 'pipe', env: { ...process.env, NODE_ENV: 'production' } })
  const [out, error, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
  if (code !== 0) stop(`${out}\n${error}`.trim())
}

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}

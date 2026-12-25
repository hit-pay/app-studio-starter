import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { DATABASE_AUTH_TOKEN, DATABASE_URL } from './env.ts'

// The app's own database, in SQLite's language. In Studio it is a Turso database, one for the draft and one for the
// published app; on its own it is a file.

export type Value = string | number | boolean | null | Uint8Array
export type Row = Record<string, string | number | null | ArrayBuffer>
/** Always pass values as `args`, never inside the SQL text. */
export type Statement = { sql: string; args?: Value[] }
/** `changed`: how many rows an insert, update or delete touched. */
export type Result = { rows: Row[]; changed: number }

type Execute = (statements: Statement[]) => Promise<Result[]>

const execute: Execute = DATABASE_URL && !DATABASE_URL.startsWith('file:') ? turso(DATABASE_URL, DATABASE_AUTH_TOKEN ?? '') : file(DATABASE_URL?.slice(5) || 'data/app.db')
let migrated: Promise<void> | undefined

/** Runs each file of backend/migrations/ once, in order. The server does it when it starts. */
export function migrate(): Promise<void> {
  return (migrated ??= apply().catch((error) => {
    migrated = undefined
    throw error
  }))
}

export const db = {
  async execute(statement: string | Statement): Promise<Result> {
    await migrate()

    return (await execute([typeof statement === 'string' ? { sql: statement } : statement]))[0]!
  },

  /** Several statements in one transaction: all apply, or none. */
  async batch(statements: Statement[]): Promise<Result[]> {
    await migrate()

    return statements.length === 0 ? [] : execute(statements)
  },
}

async function apply(): Promise<void> {
  // The built app has them beside it.
  const dir = [join(import.meta.dir, 'migrations'), join(import.meta.dir, '../../migrations')].find((path) => existsSync(path))!
  await execute([{ sql: 'CREATE TABLE IF NOT EXISTS _migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)' }])
  const done = async () => new Set((await execute([{ sql: 'SELECT name FROM _migrations' }]))[0]!.rows.map((row) => String(row.name)))
  const before = await done()

  for (const name of readdirSync(dir).filter((one) => one.endsWith('.sql')).sort()) {
    if (before.has(name)) continue
    const sql = readFileSync(join(dir, name), 'utf8').replace(/^\s*--.*$/gm, '')
    try {
      await execute([
        { sql: 'INSERT INTO _migrations (name, applied_at) VALUES (?, ?)', args: [name, new Date().toISOString()] },
        ...sql.split(/;\s*(?:\n|$)/).filter((one) => one.trim()).map((one) => ({ sql: one })),
      ])
    } catch (error) {
      // A second server that starts at the same moment was first.
      if (!(await done()).has(name)) throw error
    }
  }
}

const plain = (value: Value) => (typeof value === 'boolean' ? Number(value) : value)

function file(path: string): Execute {
  let open: Promise<import('bun:sqlite').Database> | undefined
  const start = async () => {
    const { Database } = await import('bun:sqlite')
    mkdirSync(join(path, '..'), { recursive: true })
    const sqlite = new Database(path, { create: true })
    for (const pragma of ['journal_mode = wal', 'busy_timeout = 5000', 'foreign_keys = on']) sqlite.run(`pragma ${pragma}`)

    return sqlite
  }

  return async (statements) => {
    const sqlite = await (open ??= start())

    return sqlite.transaction(() => statements.map(({ sql, args = [] }) => {
      const rows = sqlite.query(sql).all(...args.map(plain)) as Row[]

      return { rows, changed: (sqlite.query('select changes() as n').get() as { n: number }).n }
    }))()
  }
}

/** Turso over HTTP: https://github.com/tursodatabase/libsql/blob/main/docs/HRANA_3_SPEC.md */
function turso(url: string, token: string): Execute {
  type Cell = { type: string; value?: string | number; base64?: string }
  const address = `${url.replace(/^libsql:/, 'https:').replace(/\/$/, '')}/v2/pipeline`
  const encode = (value: Value): Cell => {
    const v = plain(value)
    if (v === null) return { type: 'null' }
    if (typeof v === 'string') return { type: 'text', value: v }
    if (typeof v !== 'number') return { type: 'blob', base64: Buffer.from(v).toString('base64').replace(/=+$/, '') }

    return Number.isSafeInteger(v) ? { type: 'integer', value: String(v) } : { type: 'float', value: v }
  }
  const decode = ({ type, value, base64 }: Cell) => {
    if (type === 'null') return null
    if (type === 'blob') return new Uint8Array(Buffer.from(base64 ?? '', 'base64')).buffer

    return type === 'text' ? String(value) : Number(value)
  }

  return async (statements) => {
    const steps = [{ sql: 'begin immediate' } as Statement, ...statements, { sql: 'commit' } as Statement].map(({ sql, args = [] }, i) => ({
      stmt: { sql, args: args.map(encode), want_rows: true }, ...(i === 0 ? {} : { condition: { type: 'ok', step: i - 1 } }),
    }))
    const last = steps.length - 1
    const undo = { stmt: { sql: 'rollback', args: [] }, condition: { type: 'not', cond: { type: 'ok', step: last } } }
    const response = await fetch(address, {
      method: 'POST',
      signal: AbortSignal.timeout(20_000),
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ requests: [{ type: 'batch', batch: { steps: [...steps, undo] } }, { type: 'close' }] }),
    })
    if (!response.ok) throw new Error(`The database answered ${response.status}.`)

    const [batch] = ((await response.json()) as { results: any[] }).results
    if (batch.type !== 'ok') throw new Error(`The database refused: ${batch.error?.message}`)
    const { step_results: results, step_errors: errors } = batch.response.result
    const error = errors.slice(0, last + 1).find((found: unknown) => found)
    if (error) throw new Error(`The database refused: ${error.message}`)

    return results.slice(1, last).map((result: any) => ({
      rows: result.rows.map((row: Cell[]) => Object.fromEntries(row.map((cell, i) => [result.cols[i].name, decode(cell)]))),
      changed: result.affected_row_count,
    }))
  }
}

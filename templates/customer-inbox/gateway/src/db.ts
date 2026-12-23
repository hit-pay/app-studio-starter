import { createClient, type InArgs, type Row } from '@libsql/client/web'

import { config } from './config.ts'

// The app's database. The app owns the schema (backend/migrations): the gateway only reads and writes rows.

export type Statement = { sql: string; args?: InArgs }

const client = createClient({ url: config.database.url, ...(config.database.authToken ? { authToken: config.database.authToken } : {}) })

export const db = {
  async execute(statement: string | Statement): Promise<Row[]> {
    const result = await client.execute(typeof statement === 'string' ? { sql: statement, args: [] } : { sql: statement.sql, args: statement.args ?? [] })
    return result.rows
  },

  /** Several statements in one transaction: all apply, or none. */
  async batch(statements: Statement[]): Promise<void> {
    await client.batch(statements.map(({ sql, args }) => ({ sql, args: args ?? [] })), 'write')
  },
}

export function isConstraintError(error: unknown): boolean {
  return /UNIQUE|PRIMARY KEY|SQLITE_CONSTRAINT/i.test(String(error))
}

/** 0 when the app has created its tables, so the gateway can say what is wrong instead of failing on every webhook. */
export async function checkSchema(): Promise<void> {
  const tables = await db.execute("SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('conversations', 'messages', 'settings')")
  if (tables.length < 3) throw new Error('The inbox tables are missing. Open the app once so it creates them, then start the gateway again.')
}

export async function readSettings(): Promise<Map<string, string>> {
  const rows = await db.execute('SELECT key, value FROM settings')
  return new Map(rows.map((row) => [String(row.key), String(row.value)]))
}

export function writeSetting(key: string, value: string | null): Statement {
  return value === null
    ? { sql: 'DELETE FROM settings WHERE key = ?', args: [key] }
    : { sql: 'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value', args: [key, value] }
}

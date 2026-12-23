// The agent's command for the business's roles: each exact title and its permissions,
// for the `roles` and `permission` options of route().
import { createRunHost } from '../backend/src/lib/host.ts'
import type { Role } from '../backend/src/lib/types.ts'

try {
  const { roles } = await createRunHost().get<{ roles: Role[] }>('/roles')
  for (const { title, permissions } of roles) console.log(`${title}\t${(permissions ?? []).join(' ')}`)
  process.exit(0)
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error))
  process.exit(1)
}

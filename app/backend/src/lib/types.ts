/** Who is signed in. The owner makes the roles and names them, so only show `role` and ask `may()` what is allowed. */
export type User = {
  id: string
  email: string
  name: string | null
  role: string | null
  /** Keys of `permissions` in studio.json. The owner and admins have `*`, which is all of them. */
  permissions: string[]
}

/** Someone who can open this app. */
export type Staff = { id: string; name: string; role: string | null }

/** A place of the business, from HitPay. There is always at least one. */
export type Location = { id: string; name: string }

export type FileMeta = {
  id: string
  entityType: string | null
  entityId: string | null
  name: string
  mimeType: string
  size: number
  createdAt: string
}

export function may(user: Pick<User, 'permissions'>, permission: string): boolean {
  return user.permissions.includes('*') || user.permissions.includes(permission)
}

/** A role of the business. HitPay adds and renames roles, so read them from the host and never list them in code. */
export type UserRole = { id: string; title: string }

/** A role with what it may do in HitPay, such as `commerce:manage`. */
export type Role = UserRole & { permissions: string[] }

export type User = {
  id: string
  email: string
  name: string | null
  role: Role | null
}

export type Location = { id: string; name: string | null }

export type Staff = {
  id: string
  name: string | null
  role_id: string | null
  role: UserRole | null
  locations: Location[]
}

export type FileMeta = {
  id: string
  entityType: string | null
  entityId: string | null
  name: string
  mimeType: string
  size: number
  createdAt: string
}

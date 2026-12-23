---
name: authentication
description: Who is signed in, their role, and how to restrict what each role can see and do. Use when a feature depends on the user or their role.
---

# Authentication

The App Studio host signs the user in. Every request to the backend already carries them:

* Backend: `c.user` is `{ id, email, name, role: { id, title, permissions } | null }`.
* Frontend: `useCurrentUser()` from `@/lib/current-user` returns the same user (`data`, `isPending`, `error`).

## Roles

The roles belong to HitPay, which adds new ones over time. Never write a list of them from memory.

* Before you restrict anything, run `bun run roles`. It prints the exact title of every role and its permissions.
* A list of roles in a page, such as a filter or a select, comes from `useRoles()` in `@/lib/roles`.
* "Managers only" means everyone who runs the shop, the owner included, not the role titled Manager. Use `permission: 'commerce:manage'`: every role that runs the shop holds it, including roles added later.
* Use `roles` only when the business owner names exact roles, and include `Owner` unless they say otherwise.
* Name the roles that may do something, never the ones that may not, so a new role starts without access.
* When the request does not say which roles, pick from what it printed and tell the business owner which roles you allowed.

## Restrict an action

Always in the backend, with the `permission` or `roles` option of `route()`:

```ts
import { route } from '../lib/app.ts'

export const shift = {
  DELETE: route<'/api/shifts/:id', Response>(async (c) => { … }, { permission: 'commerce:manage' }),
}
```

A user without the role gets a 403 with "You do not have permission to do this.", which the page can show.

## Adapt the UI

Hide or disable what the user cannot do, with the same rule as the backend: `useCurrentUser().data?.role?.permissions.includes('commerce:manage')`. This is only for a clearer page: the backend check is what protects the data.

## Record who did something

Store `c.user.id` with the row (e.g. `created_by`). Show names with `useStaff()`, matching on `id`.

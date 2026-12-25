import { may, type User } from 'backend/types'

import studio from '../../../studio.json'

type Shown = { path: string; icon: string; /** Without it, everyone sees it. */ permission?: string }
type Place = Shown & { title: string }

/** studio.json: how the app appears in Studio, and what not everyone may do. */
export const manifest = { ...studio, pages: studio.pages as Place[], actions: studio.actions as (Shown & { label: string })[], secrets: studio.secrets as { name: string }[] }

const allowed = <T extends Shown>(user: Pick<User, 'permissions'>, all: T[]): T[] => all.filter((one) => !one.permission || may(user, one.permission))
export const pagesOf = (user: Pick<User, 'permissions'>) => allowed(user, manifest.pages)
export const actionsOf = (user: Pick<User, 'permissions'>) => allowed(user, manifest.actions)

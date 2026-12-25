import { may, type User } from 'backend/types'

import studio from '../../../studio.json'

type Place = { path: string; title: string; icon: string; /** Without it, everyone sees the page. */ permission?: string }

/** studio.json: how the app appears in Studio, and what not everyone may do. */
export const manifest = { ...studio, pages: studio.pages as Place[], actions: studio.actions as object[], secrets: studio.secrets as { name: string }[] }

export const pagesOf = (user: Pick<User, 'permissions'>): Place[] => manifest.pages.filter((page) => !page.permission || may(user, page.permission))

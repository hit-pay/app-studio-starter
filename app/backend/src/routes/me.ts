import { json, route } from '../lib/app.ts'
import { isDraft, STUDIO_WEB_URL } from '../lib/env.ts'

/** Who is signed in, and what the page needs to talk to Studio around it. */
export const me = {
  GET: route((c) => json({ ...c.user, draft: isDraft, studio: STUDIO_WEB_URL ? new URL(STUDIO_WEB_URL).origin : null })),
}

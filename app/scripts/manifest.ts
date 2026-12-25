/** The names that Studio can draw. */
const ICONS = 'app home list box scan clock inbox chat calendar people tag chart settings plus search check close back next edit trash star'.split(' ')

/** What Studio's navigation cannot show in a studio.json. `bun run build` starts with this. */
export function problems(value: unknown): string[] {
  const found: string[] = []
  const m = value as Record<string, any> | null
  const text = (at: string, v: unknown, max: number) => {
    if (typeof v !== 'string' || !v.trim() || v.length > max) found.push(`${at} must be a text of 1 to ${max} characters`)
  }
  const icon = (at: string, v: unknown) => {
    if (!ICONS.includes(v as string)) found.push(`${at} must be one of: ${ICONS.join(', ')}`)
  }
  const path = (at: string, v: unknown) => {
    if (typeof v !== 'string' || !/^\/(?!\/)[\w\-/?=&.]*$/.test(v) || v.startsWith('/api')) found.push(`${at} must be an address inside the app, such as /history`)
  }
  const list = (at: string, v: unknown, max: number): any[] => {
    if (Array.isArray(v) && v.length <= max) return v
    found.push(`${at} must be a list of at most ${max}`)

    return []
  }

  if (typeof m !== 'object' || m === null) return ['studio.json must be an object']
  text('name', m.name, 60)
  icon('icon', m.icon)

  const permissions = list('permissions', m.permissions ?? [], 100)
  const known = (at: string, key: unknown) => {
    if (!permissions.some((one) => one?.key === key)) found.push(`${at} has a permission that is not in permissions: ${String(key)}`)
  }
  permissions.forEach((one, i) => {
    if (typeof one?.key !== 'string' || !/^[a-z][a-z0-9_.-]{0,39}$/.test(one.key)) found.push(`permissions[${i}].key must be like shifts.plan`)
    text(`permissions[${i}].title`, one?.title, 80)
  })
  if (new Set(permissions.map((one) => one?.key)).size !== permissions.length) found.push('two permissions have the same key')
  list('roles', m.roles ?? [], 20).forEach((role, i) => {
    text(`roles[${i}].name`, role?.name, 60)
    list(`roles[${i}].permissions`, role?.permissions, 100).forEach((key) => known(`roles[${i}]`, key))
  })

  const pages = list('pages', m.pages, 12)
  pages.forEach((page, i) => {
    text(`pages[${i}].title`, page?.title, 40)
    path(`pages[${i}].path`, page?.path)
    icon(`pages[${i}].icon`, page?.icon)
    if (page?.permission !== undefined) known(`pages[${i}]`, page.permission)
  })
  if (pages[0]?.path !== '/' || pages[0]?.permission) found.push('the first page must be /, for everyone')
  if (new Set(pages.map((page) => page?.path)).size !== pages.length) found.push('two pages have the same path')
  list('actions', m.actions, 3).forEach((action, i) => {
    text(`actions[${i}].label`, action?.label, 40)
    path(`actions[${i}].path`, action?.path)
    icon(`actions[${i}].icon`, action?.icon)
    if (action?.permission !== undefined) known(`actions[${i}]`, action.permission)
  })
  list('data', m.data, 4).forEach((scope) => {
    if (!['products:read', 'orders:read', 'customers:read'].includes(scope)) found.push(`data has an unknown entry: ${String(scope)}`)
  })
  list('secrets', m.secrets, 20).forEach((secret, i) => {
    if (typeof secret?.name !== 'string' || !/^[A-Z][A-Z0-9_]{1,59}$/.test(secret.name) || /^(STUDIO|DATABASE)_|^(PORT|PATH|HOME|NODE_ENV)$/.test(secret.name)) found.push(`secrets[${i}].name must be like SMS_API_KEY`)
    text(`secrets[${i}].reason`, secret?.reason, 200)
  })
  const offered = list('public', m.public ?? [], 30)
  const open = (at: string, v: unknown) => {
    if (typeof v !== 'string' || !/^\/api\/public(\/[A-Za-z0-9_-]{1,60}){1,4}$/.test(v)) found.push(`${at} must be like /api/public/bookings`)
  }
  offered.forEach((one, i) => {
    const at = `public[${i}]`
    if (!['GET', 'POST'].includes(one?.method)) found.push(`${at}.method must be GET or POST`)
    open(`${at}.path`, one?.path)
    text(`${at}.title`, one?.title, 80)
    if (one?.done !== undefined) text(`${at}.done`, one.done, 300)
    if (one?.list !== undefined) {
      if (one.method !== 'GET') found.push(`${at}.list is only for a GET`)
      text(`${at}.list.title`, one.list?.title, 40)
      for (const name of ['text', 'note']) if (one.list?.[name] !== undefined) text(`${at}.list.${name}`, one.list[name], 40)
    }
    list(`${at}.fields`, one?.fields ?? [], 20).forEach((field, n) => {
      const here = `${at}.fields[${n}]`
      text(`${here}.key`, field?.key, 40)
      text(`${here}.label`, field?.label, 80)
      if (!['text', 'long', 'email', 'phone', 'number', 'date', 'choice', 'tick'].includes(field?.type)) found.push(`${here}.type must be text, long, email, phone, number, date, choice or tick`)
      if (field?.type === 'choice' && !field.from && !field.options?.length) found.push(`${here} needs options, or from`)
      list(`${here}.options`, field?.options ?? [], 50).forEach((option) => text(`${here}.options`, option, 80))
      if (field?.from !== undefined) {
        open(`${here}.from`, field.from)
        if (!offered.some((other) => other?.method === 'GET' && other.path === field.from)) found.push(`${here}.from must be a GET that public offers`)
      }
    })
  })
  if (new Set(offered.map((one) => `${one?.method} ${one?.path}`)).size !== offered.length) found.push('public has the same endpoint twice')

  return found
}

// The app is a frame in Studio. They talk with postMessage, and only with each other: a message counts when it comes from
// Studio's exact origin and window, and ours go only to that origin. Every message is { studio: 1, type, ... }.

export type Around = { origin: string | null; draft: boolean; manifest: { name: string; icon: string; pages: object[]; actions: object[]; secrets: { name: string }[] }; open(path: string): void }

/** The colors that the app takes from Studio, so that it stands on the same ground. */
const COLORS = ['--bg', '--surface']
/** A plain color: no url(), no var(), nothing that ends the declaration. */
const COLOR = /^(#[0-9a-f]{3,8}|(rgb|rgba|hsl|hsla|oklch|oklab)\([\d\s.,%/a-z+-]{1,60}\))$/i

/** Studio shows the pages and the person around the app, so the app leaves them out. */
export const framed = window.parent !== window
let origin: string | null = null

function tell(type: string, data: Record<string, unknown> = {}): void {
  if (framed && origin) window.parent.postMessage({ studio: 1, type, ...data }, origin)
}

const here = () => location.pathname + location.search
export const tellPath = () => tell('path', { path: here() })

export function connect(host: Around): void {
  if (!framed || !host.origin) return
  // On a Mac and a phone, the page around the app is Studio's too, at the address of the app itself.
  const around = location.ancestorOrigins?.[0]
  origin = around === location.origin ? around : host.origin

  const { secrets, ...manifest } = host.manifest
  const ready = () => tell('ready', { manifest: { ...manifest, secrets: secrets.map((one) => one.name) }, path: here() })

  window.addEventListener('message', (event) => {
    if (event.origin !== origin || event.source !== window.parent || event.data?.studio !== 1) return
    const { type, ...data } = event.data as Record<string, unknown>

    if (type === 'hello') ready()
    if (type === 'go' && isPath(data.path)) host.open(data.path)
    if (type === 'theme') setTheme(data)
    if (type === 'select' && host.draft) setSelecting(data.on === true)
  })
  ready()
}

/** An address inside the app. "//other.site" and "/\other.site" would leave it. */
const isPath = (path: unknown): path is string => typeof path === 'string' && path.length <= 500 && /^\/(?![/\\])/.test(path)

/** On its own, the app follows the computer. In Studio, it follows Studio. */
const system = window.matchMedia('(prefers-color-scheme: dark)')
const setDark = (on: boolean) => document.documentElement.classList.toggle('dark', on)
setDark(system.matches)
system.addEventListener('change', () => {
  if (!origin) setDark(system.matches)
})

function setTheme({ scheme, variables }: Record<string, unknown>): void {
  if (scheme === 'light' || scheme === 'dark') setDark(scheme === 'dark')
  const colors = typeof variables === 'object' && variables !== null ? (variables as Record<string, unknown>) : {}

  for (const name of COLORS) {
    const color = colors[name]
    if (typeof color === 'string' && COLOR.test(color.trim())) document.documentElement.style.setProperty(name, color)
    else document.documentElement.style.removeProperty(name)
  }
}

// ---- Selecting: in a draft, a click tells Studio what was clicked instead of using it.

let hovered: Element | null = null

function setSelecting(on: boolean): void {
  const change = on ? 'addEventListener' : 'removeEventListener'
  document[change]('pointerover', hover, true)
  for (const type of ['pointerdown', 'mousedown', 'mouseup', 'click', 'submit']) document[change](type, pick, true)
  document[change]('keydown', leave, true)
  mark(null)
}

function mark(element: Element | null): void {
  hovered?.removeAttribute('data-studio-hover')
  hovered = element
  hovered?.setAttribute('data-studio-hover', '')
}

const hover = (event: Event) => mark(partOf(event.target))

function leave(event: Event): void {
  if ((event as KeyboardEvent).key !== 'Escape') return
  event.preventDefault()
  setSelecting(false)
  tell('select-ended')
}

function pick(event: Event): void {
  event.preventDefault()
  event.stopImmediatePropagation()
  const element = event.type === 'click' ? partOf(event.target) : null
  if (element) tell('selected', describe(element))
}

/** The smallest thing a person would name: a button and not its icon. */
const partOf = (target: EventTarget | null) =>
  target instanceof Element ? target.closest('button, a, input, select, textarea, label, th, td, h1, h2, h3, p, dt, dd, li, img, [data-slot]') : null

const NAMES: Record<string, string> = {
  button: 'Button', a: 'Link', input: 'Field', select: 'Choice', textarea: 'Field', label: 'Label', th: 'Column', td: 'Cell', h1: 'Title', h2: 'Heading', h3: 'Heading', p: 'Text', dt: 'Label', dd: 'Value', li: 'Item', img: 'Picture',
}

/** `path` says where in the app and where in the page, such as "/shifts main > button". */
function describe(element: Element): { path: string; label: string; text: string } {
  const slot = element.getAttribute('data-slot')?.replaceAll('-', ' ')
  const name = NAMES[element.tagName.toLowerCase()] ?? (slot ? slot[0]!.toUpperCase() + slot.slice(1) : 'Part')
  // What someone typed can be private and is not sent; innerText leaves it out.
  const words = (element.getAttribute('aria-label') ?? (element.matches('input, textarea, select') ? '' : (element as HTMLElement).innerText ?? '')).replace(/\s+/g, ' ').trim()
  const steps: string[] = []

  for (let at: Element | null = element; at && at.id !== 'root' && at !== document.body; at = at.parentElement) {
    const same = [...(at.parentElement?.children ?? [])].filter((other) => other.tagName === at!.tagName)
    const named = at.getAttribute('data-slot')
    steps.unshift(`${at.tagName.toLowerCase()}${named ? `[${named}]` : ''}${same.length > 1 ? `:nth-of-type(${same.indexOf(at) + 1})` : ''}`)
  }
  while (steps.length > 1 && steps.join(' > ').length > 340) steps.shift()

  return { path: `${location.pathname.slice(0, 150)} ${steps.join(' > ')}`.slice(0, 500), label: words ? `${name} "${words.slice(0, 60)}"` : name, text: words.slice(0, 2000) }
}

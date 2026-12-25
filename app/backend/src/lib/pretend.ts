import type { User } from './types.ts'

// A small invented business, for trying the app outside Studio with `bun run start`. It answers as Studio does. Never used
// in Studio: there, every number comes from the real business.

export const someone: User = { id: 'person-1', name: 'Dev Owner', email: 'owner@example.test', role: null, permissions: ['*'] }

const people = [
  { id: 'person-1', name: 'Dev Owner', role: null },
  { id: 'person-2', name: 'Mei Tan', role: 'Supervisor' },
  { id: 'person-3', name: 'Arjun Rao', role: 'Crew' },
]
const names = ['Flat white', 'Iced latte', 'Croissant', 'Banana bread', 'Matcha', 'Granola bowl']
const products = names.map((name, n) => ({
  id: `product-${n}`, name, status: 'published', currency: 'sgd', price: 4 + n * 1.5, is_manageable: true, quantity: n * 7, images: [],
  variations: n === 1 ? ['Regular', 'Large'].map((size, v) => ({ id: `variation-${v}`, values: [{ key: 'Size', value: size }], price: 6 + v, quantity: 10 })) : [],
}))
const orders = Array.from({ length: 24 }, (_, n) => ({
  id: `order-${n}`, order_display_number: 1024 - n, status: 'completed', location_id: n % 2 ? 'place-1' : 'place-2', currency: 'sgd',
  created_at: new Date(Date.now() - n * 5 * 3_600_000).toISOString(),
  line_items: [{ item_type: 'product', related_id: `product-${n % names.length}`, name: names[n % names.length], quantity: 1 + (n % 3) }],
}))
const customers = ['Siti Rahma', 'Leo Wong', 'Ana Cruz'].map((name, n) => ({ id: `customer-${n}`, name, email: `customer${n}@example.test` }))
const locations = [{ id: 'place-1', name: 'Tiong Bahru' }, { id: 'place-2', name: 'Katong' }]
const business: Record<string, object[]> = { products, orders, customers, locations }

export function pretend(path: string, asked: unknown): unknown {
  if (path === '/people') return { data: people }
  if (path === '/services') return { data: [{ key: 'hitpay', name: 'HitPay', access: 'read', status: 'connected' }] }
  if (path !== '/services/hitpay/request') return { status: 403, body: null }

  const { path: wanted, query } = asked as { path: string; query: Record<string, string> }
  const [, , kind = '', id] = wanted.split('/')
  const all = business[kind] ?? []
  if (id) return { status: 200, body: all.find((one) => 'id' in one && one.id === id) ?? null }
  const [size, page] = [Number(query.per_page ?? 25), Number(query.page ?? 1)]
  const status = [query['statuses[]'] ?? []].flat()
  const found = kind === 'orders' && status.length > 0 ? orders.filter((order) => status.includes(order.status)) : all

  return { status: 200, body: { data: found.slice((page - 1) * size, page * size), meta: { current_page: page, last_page: Math.ceil(found.length / size) || 1, total: found.length } } }
}

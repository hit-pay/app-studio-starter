import type { StockStatus } from 'backend'

import { daysUntil, expiryLabel, STATUS_LABEL } from '@/lib/stock'
import { Badge } from '@ui/badge'

const STATUS_TONE = { ok: 'green', low: 'orange', out: 'red' } as const

export function StockBadge({ status }: { status: StockStatus }) {
  return <Badge tone={STATUS_TONE[status]}>{STATUS_LABEL[status]}</Badge>
}

/** How soon a batch expires: red once it has passed, orange within `soonDays`, plain after that. */
export function ExpiryBadge({ day, soonDays }: { day: string | null; soonDays: number }) {
  if (!day) return <Badge tone="grey">No expiry</Badge>
  const days = daysUntil(day)
  return <Badge tone={days < 0 ? 'red' : days <= soonDays ? 'orange' : 'grey'}>{expiryLabel(day)}</Badge>
}

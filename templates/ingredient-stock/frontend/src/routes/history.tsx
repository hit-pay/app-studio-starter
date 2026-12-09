import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { MovementKind } from 'backend'
import { useState } from 'react'

import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { DatePickerRange } from '@/components/form/date-picker'
import { PageLayout } from '@/components/layout/page-layout'
import { LocationSelect } from '@/components/stock/location-select'
import { ErrorBanner, LoadingRows } from '@/components/stock/states'
import { call } from '@/lib/api'
import { useLocationChoice } from '@/lib/location-choice'
import { addDays, dayString, formatChange, formatDateTime, KIND_LABEL } from '@/lib/stock'
import { Badge } from '@ui/badge'

export const Route = createFileRoute('/history')({ component: History })

const KIND_TONE: Record<MovementKind, 'blue' | 'green' | 'orange' | 'red' | 'grey' | 'purple'> = {
  sale: 'blue',
  sale_reversed: 'grey',
  received: 'green',
  waste: 'red',
  count: 'purple',
}

/** Every change to stock at a location: sales from HitPay, deliveries, waste and count corrections. */
function History() {
  const choice = useLocationChoice()
  const [range, setRange] = useState(() => ({ from: addDays(new Date(), -6), to: new Date() }))
  const [kind, setKind] = useState<string | null>(null)
  const [page, setPage] = useState(1)

  const query = {
    locationId: choice.locationId,
    kind,
    from: dayString(range.from),
    to: dayString(range.to),
    offsetMinutes: new Date().getTimezoneOffset(),
    page,
  }
  const movements = useQuery({
    queryKey: ['movements', query],
    enabled: choice.locationId !== null,
    placeholderData: keepPreviousData,
    queryFn: () => call('GET', '/api/movements', { query }),
  })

  const table = useDataTable({
    schema: {
      key: 'movements',
      mode: 'server',
      search: false,
      filters: [{ key: 'kind', title: 'Type', options: Object.entries(KIND_LABEL).map(([value, label]) => ({ value, label })) }],
      pagination: { pageSize: 20, pageSizes: [20] },
      emptyState: { title: 'Nothing in this range', description: 'Sales, deliveries, waste and counts show here.', media: 'search' },
      columns: [
        { key: 'when', title: 'When', locked: true },
        { key: 'ingredient', title: 'Ingredient' },
        { key: 'kind', title: 'Type' },
        { key: 'change', title: 'Change' },
        { key: 'note', title: 'Details' },
        { key: 'by', title: 'By' },
      ],
    },
    data: (movements.data?.rows ?? []).map((movement) => ({
      id: movement.id,
      when: formatDateTime(movement.createdAt),
      ingredient: movement.ingredientName,
      kind: movement.kind,
      change: formatChange(movement.quantity, movement.unit),
      note: movement.note ?? '—',
      by: movement.byName,
    })),
    total: movements.data?.total ?? 0,
    onQueryChange: (next) => {
      setPage(next.page)
      setKind(next.filters.kind || null)
    },
  })

  return (
    <PageLayout
      title="History"
      description="Every change to stock, newest first."
      actions={<LocationSelect locations={choice.locations} value={choice.locationId} onChange={choice.setLocationId} />}
    >
      {movements.isPending ? (
        <LoadingRows rows={5} />
      ) : movements.error ? (
        <ErrorBanner error={movements.error} onRetry={() => movements.refetch()} />
      ) : (
        <DataTable
          table={table}
          toolbarExtra={
            <DatePickerRange
              selected={{ from: range.from, to: range.to }}
              disabled={{ after: new Date() }}
              onSelect={(picked) => {
                if (!picked?.from) return
                setRange({ from: picked.from, to: picked.to ?? picked.from })
                table.setPage(1)
              }}
            />
          }
          cells={{
            kind: (value) => <Badge tone={KIND_TONE[value as MovementKind]}>{KIND_LABEL[value as MovementKind]}</Badge>,
            change: (value) => <span className={String(value).startsWith('−') ? 'text-sm text-oc-destructive' : 'text-sm text-oc-success-strong'}>{String(value)}</span>,
          }}
        />
      )}
    </PageLayout>
  )
}

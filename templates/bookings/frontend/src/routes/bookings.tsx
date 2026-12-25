import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { BookingStatus } from 'backend'
import { useState } from 'react'

import { ErrorBanner, LoadingRows } from '@/components/app/states'
import { BookingDialog, type BookingDraft } from '@/components/booking/booking-dialog'
import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { MetricCard } from '@/components/displaying-data/metric-card'
import { PageLayout } from '@/components/layout/page-layout'
import { call } from '@/lib/api'
import { formatWhen, STATUS } from '@/lib/bookings'
import { downloadCsv } from '@/lib/csv'
import { Badge } from '@ui/badge'
import { Button } from '@ui/button'

export const Route = createFileRoute('/bookings')({ component: Bookings })

function Bookings() {
  const bookings = useQuery({ queryKey: ['bookings', 'all'], queryFn: () => call('GET', '/api/bookings') })
  const [draft, setDraft] = useState<BookingDraft | null>(null)
  const rows = bookings.data ?? []
  const [now, today] = [new Date().toISOString(), new Date().toDateString()]
  const count = (test: (one: (typeof rows)[number]) => boolean) => String(rows.filter(test).length)

  const table = useDataTable({
    schema: {
      key: 'bookings',
      mode: 'client',
      search: { placeholder: 'Search customers, services or staff' },
      tabs: [
        { key: 'next', title: 'Coming up', value: 'next' },
        { key: 'past', title: 'Past', value: 'past' },
        { key: 'all', title: 'All', value: null },
      ],
      tabKey: 'tense',
      pagination: { pageSize: 20 },
      emptyState: { title: 'No bookings here', description: 'Bookings you add in the calendar show here.', media: 'icon' },
      columns: [
        { key: 'customer', title: 'Customer', locked: true },
        { key: 'when', title: 'When', search: false },
        { key: 'service', title: 'Service' },
        { key: 'member', title: 'With' },
        { key: 'status', title: 'State', search: false },
      ],
    },
    // What comes next first, then the past from the latest.
    data: [...rows.filter((one) => one.endsAt > now).reverse(), ...rows.filter((one) => one.endsAt <= now)].map((one) => ({
      id: one.id, tense: one.endsAt > now ? 'next' : 'past', customer: one.customerName, when: formatWhen(one.startsAt), service: one.service, member: one.member, status: one.status,
    })),
  })
  const save = () =>
    downloadCsv('Bookings', [
      ['Start', 'End', 'Customer', 'Contact', 'Service', 'With', 'State', 'Note'],
      ...rows.map((one) => [one.startsAt, one.endsAt, one.customerName, one.contact, one.service, one.member, STATUS[one.status].label, one.note]),
    ])

  return (
    <PageLayout title="Bookings" actions={<Button variant="outline" disabled={rows.length === 0} onClick={save}>Download CSV</Button>}>
      {bookings.isPending ? (
        <LoadingRows rows={5} />
      ) : bookings.error ? (
        <ErrorBanner error={bookings.error} onRetry={() => bookings.refetch()} />
      ) : (
        <div className="flex flex-col gap-6">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <MetricCard title="Today" content={count((one) => one.status !== 'cancelled' && new Date(one.startsAt).toDateString() === today)} />
            <MetricCard title="Coming up" content={count((one) => one.status === 'booked' && one.startsAt > now)} />
            <MetricCard title="Did not come" content={count((one) => one.status === 'missed')} />
          </div>
          <DataTable
            table={table}
            cells={{ status: (value) => <Badge tone={STATUS[value as BookingStatus].tone}>{STATUS[value as BookingStatus].label}</Badge> }}
            onRowClick={(row) => setDraft(rows.find((one) => one.id === row.id) ?? null)}
          />
        </div>
      )}
      <BookingDialog draft={draft} onClose={() => setDraft(null)} />
    </PageLayout>
  )
}

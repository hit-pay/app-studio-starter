import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'

import { CalendarView, useCalendarView } from '@/components/app/calendar-view'
import { ErrorBanner, LoadingRows } from '@/components/app/states'
import { BookingDialog, type BookingDraft } from '@/components/booking/booking-dialog'
import { Select } from '@/components/form/select'
import { PageLayout } from '@/components/layout/page-layout'
import { call } from '@/lib/api'
import { useTeam } from '@/lib/bookings'
import { Button } from '@ui/button'

export const Route = createFileRoute('/')({
  component: Calendar,
  // The main button "New booking" of studio.json opens /?new=now.
  validateSearch: (search: Record<string, unknown>): { new?: string } => (search.new ? { new: 'now' } : {}),
})

function Calendar() {
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const view = useCalendarView()
  const team = useTeam()
  const [memberId, setMemberId] = useState<string | null>(null)
  const [draft, setDraft] = useState<BookingDraft | null>(null)
  const range = { from: view.from.toISOString(), to: view.to.toISOString() }
  const bookings = useQuery({ queryKey: ['bookings', range], queryFn: () => call('GET', '/api/bookings', { query: range }), placeholderData: keepPreviousData })

  const add = (startsAt = nextHour()) => setDraft({ id: null, startsAt, memberId })
  useEffect(() => {
    if (!search.new) return
    add()
    void navigate({ search: {}, replace: true })
  }, [search.new])

  const shown = (bookings.data ?? []).filter((one) => one.status !== 'cancelled' && (!memberId || one.memberId === memberId))

  return (
    <PageLayout
      title="Calendar"
      actions={
        <>
          {(team.data?.length ?? 0) > 1 ? (
            <Select
              className="w-44"
              aria-label="Whose bookings"
              value={memberId ?? 'all'}
              options={[{ value: 'all', label: 'Everyone' }, ...team.data!.map((one) => ({ value: one.id, label: one.name }))]}
              onValueChange={(value) => setMemberId(value === 'all' ? null : (value as string | null))}
            />
          ) : null}
          <Button onClick={() => add()}>New booking</Button>
        </>
      }
    >
      {bookings.isPending ? (
        <LoadingRows rows={5} />
      ) : bookings.error ? (
        <ErrorBanner error={bookings.error} onRetry={() => bookings.refetch()} />
      ) : (
        <CalendarView
          view={view}
          events={shown.map((one) => ({ id: one.id, title: one.customerName, note: `${one.service}, ${one.member}`, start: one.startsAt, end: one.endsAt, color: one.color }))}
          onOpen={(id) => setDraft(shown.find((one) => one.id === id) ?? null)}
          onAdd={add}
        />
      )}
      <BookingDialog draft={draft} onClose={() => setDraft(null)} />
    </PageLayout>
  )
}

function nextHour(): Date {
  const now = new Date()

  return new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours() + 1)
}

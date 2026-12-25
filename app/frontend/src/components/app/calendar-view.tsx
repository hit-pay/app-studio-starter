import { LeftRegular, RightRegular } from '@mingcute/react/core-regular'
import { useEffect, useRef, useState } from 'react'

import { Select } from '@/components/form/select'
import { cn } from '@/lib/utils'
import { Button } from '@ui/button'

export type CalendarEvent = { id: string; title: string; note?: string; start: string; end: string; color?: string }
export type CalendarSpan = 'day' | 'week' | 'month'

/** The height of an hour, in pixels. */
const HOUR = 52
const EVENT = 'overflow-hidden rounded-md border-l-3 border-(--event) bg-[color-mix(in_oklab,var(--event)_16%,var(--oc-card))] px-1.5 text-left text-xs text-oc-foreground outline-none focus-visible:ring-2 focus-visible:ring-oc-ring'

/** By the calendar and not by 24 hours, which is wrong when the clocks change. */
const plusDays = (date: Date, days: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + days)
const monday = (date: Date) => plusDays(date, -((date.getDay() + 6) % 7))
const time = (date: Date) => date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
const color = (event: CalendarEvent) => ({ '--event': event.color ?? 'var(--oc-primary)' }) as Record<string, string>
const label = (event: CalendarEvent) => `${time(new Date(event.start))} ${event.title}${event.note ? `, ${event.note}` : ''}`

/** What a calendar shows: `from`, up to but without `to`. On a phone it starts with one day. */
export function useCalendarView() {
  const [state, show] = useState<{ span: CalendarSpan; date: Date }>(() => ({ span: window.innerWidth < 760 ? 'day' : 'week', date: new Date() }))
  const { span, date } = state
  const month = new Date(date.getFullYear(), date.getMonth(), 1)
  const from = span === 'day' ? plusDays(date, 0) : monday(span === 'week' ? date : month)
  const to = plusDays(span === 'month' ? monday(new Date(date.getFullYear(), date.getMonth() + 1, 0)) : from, span === 'day' ? 1 : 7)

  return { ...state, from, to, show }
}

/** A day, a week or a month with what happens in it. `onAdd` gets the hour that was clicked. */
export function CalendarView({ view, events, onOpen, onAdd }: {
  view: ReturnType<typeof useCalendarView>
  events: CalendarEvent[]
  onOpen: (id: string) => void
  onAdd?: (start: Date) => void
}) {
  const { span, date, from, to, show } = view
  const days = Array.from({ length: Math.round((to.getTime() - from.getTime()) / 86_400_000) }, (_, i) => plusDays(from, i))
  const step = (by: number) => show({ span, date: span === 'month' ? new Date(date.getFullYear(), date.getMonth() + by, 1) : plusDays(date, span === 'week' ? 7 * by : by) })
  const title = date.toLocaleDateString(undefined, span === 'day' ? { weekday: 'long', day: 'numeric', month: 'long' } : { month: 'long', year: 'numeric' })
  const parts = { days, events, onOpen, onDay: (day: Date) => show({ span: 'day', date: day }) }

  return (
    <div data-slot="calendar-view" className="overflow-hidden rounded-xl border border-oc-border bg-oc-card">
      <div className="flex flex-wrap items-center gap-2 border-b border-oc-border p-3">
        <h2 className="min-w-40 flex-1 text-sm font-medium">{title}</h2>
        <Button variant="outline" size="icon-sm" aria-label="Earlier" onClick={() => step(-1)}>
          <LeftRegular />
        </Button>
        <Button variant="outline" size="sm" onClick={() => show({ span, date: new Date() })}>
          Today
        </Button>
        <Button variant="outline" size="icon-sm" aria-label="Later" onClick={() => step(1)}>
          <RightRegular />
        </Button>
        <Select
          className="w-28"
          aria-label="Shows"
          value={span}
          options={[{ value: 'day', label: 'Day' }, { value: 'week', label: 'Week' }, { value: 'month', label: 'Month' }]}
          onValueChange={(next) => typeof next === 'string' && show({ span: next as CalendarSpan, date })}
        />
      </div>
      {span === 'month' ? <Month {...parts} month={date.getMonth()} /> : <Hours {...parts} onAdd={onAdd} />}
    </div>
  )
}

type Parts = { days: Date[]; events: CalendarEvent[]; onOpen: (id: string) => void; onDay: (day: Date) => void }

const isToday = (day: Date) => plusDays(new Date(), 0).getTime() === day.getTime()
const eventsOn = (events: CalendarEvent[], day: Date) =>
  events.filter((event) => Date.parse(event.start) < plusDays(day, 1).getTime() && Date.parse(event.end) > day.getTime()).sort((a, b) => Date.parse(a.start) - Date.parse(b.start))
/** The time on the clock, as a distance from the top. */
const top = (date: Date) => (date.getHours() + date.getMinutes() / 60) * HOUR

/** Events at the same time stand next to each other. They come sorted by start. */
function lanes(events: CalendarEvent[]): Map<string, { lane: number; of: number }> {
  const places = new Map<string, { lane: number; of: number }>()
  let group: string[] = []
  let ends: number[] = []
  const close = () => {
    for (const id of group) places.get(id)!.of = ends.length
    group = []
    ends = []
  }

  for (const event of events) {
    const start = Date.parse(event.start)
    if (ends.every((end) => end <= start)) close()
    const free = ends.findIndex((end) => end <= start)
    const lane = free < 0 ? ends.length : free
    ends[lane] = Date.parse(event.end)
    places.set(event.id, { lane, of: 1 })
    group.push(event.id)
  }
  close()

  return places
}

function Hours({ days, events, onOpen, onAdd, onDay }: Parts & { onAdd?: (start: Date) => void }) {
  const grid = useRef<HTMLDivElement>(null)
  // Opens at eight in the morning.
  useEffect(() => grid.current?.scrollTo(0, 8 * HOUR), [])

  return (
    <div ref={grid} className="grid max-h-[65vh] min-h-80 overflow-auto" style={{ gridTemplateColumns: `3.25rem repeat(${days.length}, minmax(${days.length > 1 ? '6.5rem' : '0'}, 1fr))` }}>
      <div className="sticky top-0 left-0 z-20 border-b border-oc-border bg-oc-card" />
      {days.map((day) => (
        <button key={+day} type="button" className={cn('sticky top-0 z-10 h-9 border-b border-oc-border bg-oc-card text-xs text-oc-muted-foreground', isToday(day) && 'font-medium text-oc-primary')} onClick={() => onDay(day)}>
          {day.toLocaleDateString(undefined, { weekday: 'short' })} {day.getDate()}
        </button>
      ))}
      <div className="sticky left-0 z-10 bg-oc-card text-right text-xs text-oc-muted-foreground" style={{ height: 24 * HOUR }}>
        {Array.from({ length: 23 }, (_, i) => (
          <span key={i} className="absolute right-2 -translate-y-1/2" style={{ top: (i + 1) * HOUR }}>
            {new Date(2026, 0, 1, i + 1).toLocaleTimeString(undefined, { hour: 'numeric' })}
          </span>
        ))}
      </div>
      {days.map((day) => {
        const shown = eventsOn(events, day)
        const places = lanes(shown)

        return (
          <div key={+day} className="relative border-l border-oc-border" style={{ height: 24 * HOUR, backgroundImage: `linear-gradient(var(--oc-border) 1px, transparent 1px)`, backgroundSize: `100% ${HOUR}px` }}>
            {onAdd
              ? Array.from({ length: 24 }, (_, hour) => (
                  <button
                    key={hour}
                    type="button"
                    tabIndex={-1}
                    className="absolute inset-x-0 hover:bg-oc-muted"
                    style={{ top: hour * HOUR + 1, height: HOUR - 1 }}
                    aria-label={`Add at ${hour}:00 on ${day.toDateString()}`}
                    onClick={() => onAdd(new Date(day.getFullYear(), day.getMonth(), day.getDate(), hour))}
                  />
                ))
              : null}
            {shown.map((event) => {
              const [start, end] = [new Date(event.start), new Date(event.end)]
              const begin = start < day ? 0 : top(start)
              const finish = end >= plusDays(day, 1) ? 24 * HOUR : top(end)
              const { lane, of } = places.get(event.id)!

              return (
                <button
                  key={event.id}
                  type="button"
                  title={label(event)}
                  className={cn(EVENT, 'absolute flex flex-col py-0.5')}
                  style={{ ...color(event), top: begin + 1, height: Math.max(finish - begin - 2, 20), left: `${(lane / of) * 100}%`, width: `calc(${100 / of}% - 3px)` }}
                  onClick={() => onOpen(event.id)}
                >
                  <span className="truncate font-medium">{event.title}</span>
                  <span className="truncate text-oc-muted-foreground">
                    {time(start)}
                    {event.note ? ` · ${event.note}` : ''}
                  </span>
                </button>
              )
            })}
          </div>
        )
      })}
    </div>
  )
}

/** On a phone a day only shows how much there is; touching it opens the day. */
function Month({ days, events, month, onOpen, onDay }: Parts & { month: number }) {
  return (
    <div className="grid grid-cols-7">
      {days.slice(0, 7).map((day) => (
        <div key={+day} className="border-b border-oc-border py-2 text-center text-xs text-oc-muted-foreground">
          {day.toLocaleDateString(undefined, { weekday: 'short' })}
        </div>
      ))}
      {days.map((day) => {
        const shown = eventsOn(events, day)

        return (
          <div key={+day} className={cn('flex min-h-16 min-w-0 flex-col gap-1 border-r border-b border-oc-border p-1 sm:min-h-24 [&:nth-child(7n)]:border-r-0', day.getMonth() !== month && 'opacity-45')}>
            <button type="button" aria-label={`${day.toDateString()}, ${shown.length}`} className={cn('flex size-7 items-center justify-center rounded-full text-xs hover:bg-oc-muted', isToday(day) && 'bg-oc-primary text-oc-primary-foreground')} onClick={() => onDay(day)}>
              {day.getDate()}
            </button>
            {shown.length > 0 ? (
              <button type="button" tabIndex={-1} aria-hidden className="flex flex-wrap gap-1 px-1 sm:hidden" onClick={() => onDay(day)}>
                {shown.slice(0, 6).map((event) => (
                  <span key={event.id} className="size-1.5 rounded-full bg-(--event)" style={color(event)} />
                ))}
              </button>
            ) : null}
            {shown.slice(0, 3).map((event) => (
              <button key={event.id} type="button" title={label(event)} className={cn(EVENT, 'hidden w-full truncate py-0.5 sm:block')} style={color(event)} onClick={() => onOpen(event.id)}>
                {label(event)}
              </button>
            ))}
            {shown.length > 3 ? (
              <button type="button" className="hidden px-1.5 text-left text-xs text-oc-muted-foreground hover:underline sm:block" onClick={() => onDay(day)}>
                {shown.length - 3} more
              </button>
            ) : null}
          </div>
        )
      })}
    </div>
  )
}

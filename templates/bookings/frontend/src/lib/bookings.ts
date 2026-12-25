import { useQuery } from '@tanstack/react-query'
import type { BookingStatus } from 'backend'

import { call } from '@/lib/api'
import type { BadgeTone } from '@ui/badge'

export const STATUS: Record<BookingStatus, { label: string; tone: BadgeTone }> = {
  booked: { label: 'Booked', tone: 'blue' },
  done: { label: 'Done', tone: 'green' },
  missed: { label: 'Did not come', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'grey' },
}

/** By the number of the day, where Sunday is 0. */
export const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']
export const WEEK = [1, 2, 3, 4, 5, 6, 0]

export const useServices = () => useQuery({ queryKey: ['services'], queryFn: () => call('GET', '/api/services') })
export const useTeam = () => useQuery({ queryKey: ['team'], queryFn: () => call('GET', '/api/team') })

export function formatWhen(iso: string): string {
  return new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso))
}

/** `HH:MM` on the clock of this device. */
export function clock(date: Date): string {
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
}

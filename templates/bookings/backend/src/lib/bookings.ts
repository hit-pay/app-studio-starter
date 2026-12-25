/** Held by the roles that change services and the team. */
export const SETUP = 'setup'

export const STATUSES = ['booked', 'done', 'missed', 'cancelled'] as const
export type BookingStatus = (typeof STATUSES)[number]

export type Service = { id: string; name: string; minutes: number; price: string | null; color: string; active: boolean }

/** `days` are numbers of the week, where Sunday is 0. `opens` and `closes` are on the clock of `timeZone`. */
export type Member = { id: string; name: string; days: number[]; opens: string; closes: string; timeZone: string | null; active: boolean }

export type Booking = {
  id: string
  serviceId: string
  service: string
  color: string
  memberId: string
  member: string
  customerId: string | null
  customerName: string
  contact: string | null
  note: string | null
  startsAt: string
  endsAt: string
  status: BookingStatus
  createdBy: string
}

export type Customer = { id: string; name: string; contact: string | null }

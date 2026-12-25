import { notFound } from './lib/app.ts'
import { booking, bookings } from './routes/bookings.ts'
import { file, files } from './routes/files.ts'
import { locations } from './routes/locations.ts'
import { me } from './routes/me.ts'
import { customers, oneMember, oneService, services, team } from './routes/setup.ts'
import { staff } from './routes/staff.ts'
import { websiteBookings, websiteServices, websiteTimes } from './routes/website.ts'

export const routes = {
  '/api/me': me,
  '/api/staff': staff,
  '/api/locations': locations,
  '/api/files': files,
  '/api/files/:id': file,
  '/api/bookings': bookings,
  '/api/bookings/:id': booking,
  '/api/services': services,
  '/api/services/:id': oneService,
  '/api/team': team,
  '/api/team/:id': oneMember,
  '/api/customers': customers,
  '/api/public/services': websiteServices,
  '/api/public/times': websiteTimes,
  '/api/public/bookings': websiteBookings,
  '/api/*': notFound,
}

export type Api = typeof routes
export type { Json } from './lib/app.ts'
export type { Booking, BookingStatus, Customer, Member, Service } from './lib/bookings.ts'

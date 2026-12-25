## Bookings

Appointments for the services of a business, in a calendar of everyone who takes them.

- Staff make the bookings. Customers cannot open the app, and get no message; do not say otherwise in a page.
- Times are stored in UTC (`2026-01-31T09:00:00.000Z`) and shown on the clock of the person's device. `team.opens` and `team.closes` are times on the clock.
- The SQL refuses two bookings of one person at the same time, for new, changed and restored ones (`FREE` in `backend/src/routes/bookings.ts`). Keep it there: two people may save in the same second.
- `ends_at` comes from the minutes of the service when the booking is saved, so changing a service leaves earlier bookings as they were.
- Hide a service or a person with `active`; do not delete them, because bookings point to them.
- `setup`: change services and the team.

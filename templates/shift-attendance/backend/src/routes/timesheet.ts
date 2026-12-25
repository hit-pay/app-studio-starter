import { json, route } from '../lib/app.ts'
import { db } from '../lib/db.ts'
import type { Host } from '../lib/host.ts'
import { BREAK_AFTER_MINUTES, LATE_AFTER_MINUTES, MANAGE, minutesBetween, staffById, staffName, type TimesheetRow } from '../lib/shifts.ts'
import { optionalString } from '../lib/validate.ts'
import { toAttendance } from './attendance.ts'
import { range, shiftsBetween } from './shifts.ts'
import { payRates } from './team.ts'

// The timesheet: per staff member, the planned and worked minutes of a period, late arrivals, missed shifts and
// the pay they come to.

/** Builds the timesheet for shifts and clock-ins in [from, to), optionally at one location. */
export async function timesheet(host: Host, from: string, to: string, locationId: string | null): Promise<TimesheetRow[]> {
  const [shifts, attendanceRows, staff, rates] = await Promise.all([
    shiftsBetween(from, to, locationId),
    db.execute({
      sql: `SELECT * FROM attendance WHERE clock_in_at >= ? AND clock_in_at < ?${locationId ? ' AND location_id = ?' : ''}`,
      args: locationId ? [from, to, locationId] : [from, to],
    }),
    staffById(host),
    payRates(),
  ])
  const attendance = attendanceRows.rows.map((row) => toAttendance(row as Record<string, unknown>))
  const shiftById = new Map(shifts.map((shift) => [shift.id, shift]))
  const attended = new Set(attendance.flatMap((item) => (item.shiftId ? [item.shiftId] : [])))
  const now = new Date().toISOString()

  const rows = new Map<string, TimesheetRow>()
  const row = (staffId: string, fallbackName: string) => {
    let found = rows.get(staffId)
    if (!found) {
      const rate = rates.get(staffId)
      found = {
        staffId,
        staffName: staffName(staff.get(staffId), fallbackName),
        scheduledMinutes: 0,
        workedMinutes: 0,
        overtimeMinutes: 0,
        lateCount: 0,
        missedShifts: 0,
        hourlyRate: rate?.hourlyRate ?? 0,
        pay: 0,
      }
      rows.set(staffId, found)
    }
    return found
  }

  for (const shift of shifts) {
    const entry = row(shift.staffId, shift.staffName)
    entry.scheduledMinutes += Math.max(0, minutesBetween(shift.startsAt, shift.endsAt) - shift.breakMinutes)
    if (shift.endsAt < now && !attended.has(shift.id)) entry.missedShifts++
  }
  for (const item of attendance) {
    const entry = row(item.staffId, item.staffName)
    const shift = item.shiftId ? shiftById.get(item.shiftId) : undefined
    // Someone still clocked in counts up to now. A short stint keeps all its minutes: the break is only taken off
    // once they worked long enough to have had it.
    const clocked = minutesBetween(item.clockInAt, item.clockOutAt ?? now)
    entry.workedMinutes += clocked >= BREAK_AFTER_MINUTES ? Math.max(0, clocked - (shift?.breakMinutes ?? 0)) : clocked
    if (shift && Date.parse(item.clockInAt) - Date.parse(shift.startsAt) > LATE_AFTER_MINUTES * 60_000) entry.lateCount++
  }
  for (const entry of rows.values()) {
    entry.overtimeMinutes = Math.max(0, entry.workedMinutes - entry.scheduledMinutes)
    entry.pay = Math.round((entry.workedMinutes / 60) * entry.hourlyRate * 100) / 100
  }
  return [...rows.values()].sort((a, b) => a.staffName.localeCompare(b.staffName))
}

/** /api/timesheet?from=&to=&locationId= (managers). */
export const timesheetRoute = {
  GET: route(
    async (c) => {
      const { from, to } = range(c.query)
      return json(await timesheet(c.host, from, to, optionalString(c.query.get('locationId'), 'Location', 100)))
    },
    { permission: MANAGE },
  ),
}

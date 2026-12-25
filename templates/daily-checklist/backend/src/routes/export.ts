import { HttpError, json, route } from '../lib/app.ts'
import { day, MANAGE } from '../lib/checklists.ts'
import { db } from '../lib/db.ts'

const MAX_ROWS = 5000

/** /api/export?from=&to=: what was filled in, one row each, for managers. The first row holds the titles. */
export const exportRuns = {
  GET: route(
    async (c) => {
      const [from, to] = [day(c.query.get('from'), 'From'), day(c.query.get('to'), 'To')]
      if (from > to) throw new HttpError(400, 'From must be on or before To.')

      const [locations, result] = await Promise.all([
        c.host.locations(),
        db.execute({
          sql: `SELECT r.run_date, r.location_id, c.title, c.kind, r.status, r.completed_by_name, r.completed_at, r.cash_counted, r.note
                FROM checklist_runs r JOIN checklists c ON c.id = r.checklist_id
                WHERE r.run_date BETWEEN ? AND ? ORDER BY r.run_date, r.location_id, c.title LIMIT ${MAX_ROWS}`,
          args: [from, to],
        }),
      ])
      const names = new Map(locations.map((location) => [location.id, location.name]))
      const text = (value: unknown) => (value === null ? null : String(value))

      return json<(string | number | null)[][]>([
        ['Date', 'Location', 'Checklist', 'Type', 'Status', 'Completed by', 'Completed at', 'Cash counted', 'Note'],
        ...result.rows.map((row) => [
          text(row.run_date), names.get(String(row.location_id)) ?? 'A removed location', text(row.title), text(row.kind), text(row.status),
          text(row.completed_by_name), text(row.completed_at), row.cash_counted === null ? null : Number(row.cash_counted), text(row.note),
        ]),
      ])
    },
    { permission: MANAGE },
  ),
}

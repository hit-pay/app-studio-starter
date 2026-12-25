import { CoinRegular, TimeRegular, WarningRegular } from '@mingcute/react/core-regular'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'

import { LocationSelect } from '@/components/app/location-select'
import { ErrorBanner, LoadingRows } from '@/components/app/states'
import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { MetricCard } from '@/components/displaying-data/metric-card'
import { DatePickerRange } from '@/components/form/date-picker'
import { PageLayout } from '@/components/layout/page-layout'
import { call } from '@/lib/api'
import { downloadCsv } from '@/lib/csv'
import { useLocations } from '@/lib/locations'
import { addDays, dayString, formatHours, formatMoney, weekStart } from '@/lib/shifts'
import { Button } from '@ui/button'

export const Route = createFileRoute('/timesheet')({ component: Timesheet })

function Timesheet() {
  const locations = useLocations()
  const [range, setRange] = useState(() => {
    const from = weekStart(new Date())
    return { from, to: addDays(from, 6) }
  })
  const [locationId, setLocationId] = useState<string | null>(null)
  // The range is whole local days: to is exclusive, the day after the last one picked.
  const query = { from: range.from.toISOString(), to: addDays(range.to, 1).toISOString(), locationId }

  const sheet = useQuery({ queryKey: ['timesheet', query], queryFn: () => call('GET', '/api/timesheet', { query }) })
  const rows = sheet.data ?? []
  const totals = rows.reduce(
    (sum, row) => ({ worked: sum.worked + row.workedMinutes, overtime: sum.overtime + row.overtimeMinutes, pay: sum.pay + row.pay, late: sum.late + row.lateCount + row.missedShifts }),
    { worked: 0, overtime: 0, pay: 0, late: 0 },
  )
  const hours = (minutes: number) => Math.round((minutes / 60) * 100) / 100
  const save = () =>
    downloadCsv(`Timesheet ${dayString(range.from)} to ${dayString(range.to)}`, [
      ['Staff', 'Scheduled hours', 'Worked hours', 'Overtime hours', 'Late', 'Missed shifts', 'Hourly rate', 'Pay'],
      ...rows.map((row) => [row.staffName, hours(row.scheduledMinutes), hours(row.workedMinutes), hours(row.overtimeMinutes), row.lateCount, row.missedShifts, row.hourlyRate, row.pay]),
    ])

  const table = useDataTable({
    schema: {
      key: 'timesheet',
      mode: 'client',
      search: { placeholder: 'Search staff' },
      sort: { fields: [{ key: 'staff', title: 'Staff' }, { key: 'workedMinutes', title: 'Worked' }], defaultKey: 'staff', defaultDir: 'asc' },
      pagination: { pageSize: 50 },
      editColumns: true,
      emptyState: { title: 'Nothing in this period', description: 'Shifts and clock-ins in the period show here.', media: 'search' },
      columns: [
        { key: 'staff', title: 'Staff', locked: true },
        { key: 'scheduled', title: 'Scheduled', search: false },
        { key: 'worked', title: 'Worked', search: false },
        { key: 'overtime', title: 'Overtime', search: false },
        { key: 'attendance', title: 'Late / missed', search: false },
        { key: 'pay', title: 'Pay', search: false },
      ],
    },
    data: rows.map((row) => ({
        id: row.staffId,
        staff: row.staffName,
        workedMinutes: row.workedMinutes,
        scheduled: formatHours(row.scheduledMinutes),
        worked: formatHours(row.workedMinutes),
        overtime: row.overtimeMinutes ? formatHours(row.overtimeMinutes) : '—',
        attendance: `${row.lateCount} / ${row.missedShifts}`,
        pay: row.hourlyRate ? formatMoney(row.pay, null) : 'No rate set',
    })),
  })

  return (
    <PageLayout
      title="Timesheet"
      description="Planned and worked hours and pay for a period."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <LocationSelect locations={locations.data ?? []} value={locationId} allLabel="All locations" onChange={setLocationId} />
          <DatePickerRange
            selected={{ from: range.from, to: range.to }}
            disabled={{ after: addDays(new Date(), 30) }}
            onSelect={(picked) => picked?.from && setRange({ from: picked.from, to: picked.to ?? picked.from })}
          />
          <Button variant="outline" disabled={rows.length === 0} onClick={save}>
            Download CSV
          </Button>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <MetricCard loading={sheet.isPending} icon={<TimeRegular />} iconColor="blue" title="Hours worked" content={formatHours(totals.worked)} />
          <MetricCard loading={sheet.isPending} icon={<TimeRegular />} iconColor={totals.overtime ? 'red' : 'grey'} title="Overtime" content={formatHours(totals.overtime)} />
          <MetricCard loading={sheet.isPending} icon={<WarningRegular />} iconColor={totals.late ? 'red' : 'grey'} title="Late or missed" content={String(totals.late)} />
          <MetricCard
            loading={sheet.isPending}
            icon={<CoinRegular />}
            iconColor="green"
            title="Pay"
            info
            tooltip="Worked hours times each hourly rate."
            content={formatMoney(totals.pay, null)}
          />
        </div>

        {sheet.isPending ? <LoadingRows rows={5} /> : sheet.error ? <ErrorBanner error={sheet.error} onRetry={() => sheet.refetch()} /> : <DataTable table={table} />}
      </div>
    </PageLayout>
  )
}

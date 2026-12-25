import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'

import { ErrorBanner, LoadingRows } from '@/components/app/states'
import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { Select } from '@/components/form/select'
import { FormLayout } from '@/components/layout/form-layout'
import { PageLayout } from '@/components/layout/page-layout'
import { call } from '@/lib/api'
import { DAYS, useTeam, WEEK } from '@/lib/bookings'
import { Badge } from '@ui/badge'
import { Banner, BannerDescription } from '@ui/banner'
import { Button } from '@ui/button'
import { Field, FieldGroup, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'
import { Switch } from '@ui/switch'
import { toast } from '@ui/toast'

export const Route = createFileRoute('/team')({ component: Team })

type Draft = { id: string | null; name: string; days: number[]; opens: string; closes: string; timeZone: string; active: boolean }

/** Of this device, until someone chooses another. */
const HERE = Intl.DateTimeFormat().resolvedOptions().timeZone
const ZONES = [...new Set([HERE, ...Intl.supportedValuesOf('timeZone')])].map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') }))

const NEW: Draft = { id: null, name: '', days: [1, 2, 3, 4, 5], opens: '09:00', closes: '18:00', timeZone: HERE, active: true }

/** Who takes bookings, and when they work. */
function Team() {
  const queryClient = useQueryClient()
  const team = useTeam()
  const [draft, setDraft] = useState<Draft | null>(null)
  const update = (patch: Partial<Draft>) => setDraft((now) => now && { ...now, ...patch })
  const open = (one: Draft) => {
    save.reset()
    setDraft(one)
  }

  const save = useMutation({
    mutationFn: ({ id, ...body }: Draft) => (id ? call('PUT', '/api/team/:id', { params: { id }, body }) : call('POST', '/api/team', { body })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['team'] })
      void queryClient.invalidateQueries({ queryKey: ['bookings'] })
      toast.add({ title: 'Saved', type: 'success' })
      setDraft(null)
    },
  })

  const table = useDataTable({
    schema: {
      key: 'team',
      mode: 'client',
      search: false,
      pagination: { pageSize: 50 },
      emptyState: { title: 'Nobody yet', description: 'Add the people who take bookings.', media: 'icon', actions: [{ key: 'add', label: 'Add someone', icon: 'add' }] },
      columns: [
        { key: 'name', title: 'Name', locked: true },
        { key: 'days', title: 'Days' },
        { key: 'hours', title: 'Hours' },
        { key: 'active', title: 'State' },
      ],
    },
    data: (team.data ?? []).map((one) => ({
      id: one.id, name: one.name, days: one.days.length === 7 ? 'Every day' : WEEK.filter((day) => one.days.includes(day)).map((day) => DAYS[day]).join(', '), hours: `${one.opens}–${one.closes}`, active: one.active,
    })),
  })

  return (
    <PageLayout title="Team" description="Who takes bookings, and when they work." actions={<Button onClick={() => open(NEW)}>Add someone</Button>}>
      {team.isPending ? (
        <LoadingRows />
      ) : team.error ? (
        <ErrorBanner error={team.error} onRetry={() => team.refetch()} />
      ) : (
        <DataTable
          table={table}
          cells={{ active: (value) => <Badge tone={value ? 'green' : 'grey'}>{value ? 'Takes bookings' : 'Away'}</Badge> }}
          onEmptyAction={() => open(NEW)}
          onRowClick={(row) => {
            const one = team.data.find((member) => member.id === row.id)
            if (one) open({ ...one, timeZone: one.timeZone ?? HERE })
          }}
        />
      )}
      <FormLayout
        mode="modal"
        open={draft !== null}
        onOpenChange={(isOpen) => !isOpen && setDraft(null)}
        title={draft?.id ? 'Working hours' : 'Add someone'}
        actions={{ cancel: { label: 'Cancel', onClick: () => setDraft(null) }, save: { label: 'Save', loading: save.isPending, onClick: () => save.mutate(draft!) } }}
      >
        {draft ? (
          <FieldGroup>
            {save.error ? (
              <Banner variant="destructive">
                <BannerDescription>{save.error.message}</BannerDescription>
              </Banner>
            ) : null}
            <Field>
              <FieldLabel htmlFor="member-name">Name</FieldLabel>
              <Input id="member-name" value={draft.name} maxLength={120} onChange={(event) => update({ name: event.target.value })} />
            </Field>
            <Field>
              <FieldLabel>Days</FieldLabel>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Days">
                {WEEK.map((day) => {
                  const on = draft.days.includes(day)

                  return (
                    <Button key={day} type="button" size="sm" variant={on ? 'default' : 'outline'} aria-pressed={on} onClick={() => update({ days: on ? draft.days.filter((one) => one !== day) : [...draft.days, day] })}>
                      {DAYS[day]}
                    </Button>
                  )
                })}
              </div>
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field>
                <FieldLabel htmlFor="member-opens">From</FieldLabel>
                <Input id="member-opens" type="time" value={draft.opens} onChange={(event) => update({ opens: event.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="member-closes">Until</FieldLabel>
                <Input id="member-closes" type="time" value={draft.closes} onChange={(event) => update({ closes: event.target.value })} />
              </Field>
            </div>
            <Field>
              <FieldLabel>Time zone</FieldLabel>
              <Select searchable options={ZONES} value={draft.timeZone} onValueChange={(value) => typeof value === 'string' && update({ timeZone: value })} />
            </Field>
            <Field orientation="horizontal">
              <Switch id="member-active" checked={draft.active} onCheckedChange={(active) => update({ active })} />
              <FieldLabel htmlFor="member-active">Takes bookings</FieldLabel>
            </Field>
          </FieldGroup>
        ) : null}
      </FormLayout>
    </PageLayout>
  )
}

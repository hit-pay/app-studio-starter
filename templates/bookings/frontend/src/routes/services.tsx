import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { Service } from 'backend'
import { useState } from 'react'

import { ErrorBanner, LoadingRows } from '@/components/app/states'
import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { FormLayout } from '@/components/layout/form-layout'
import { PageLayout } from '@/components/layout/page-layout'
import { call } from '@/lib/api'
import { useServices } from '@/lib/bookings'
import { Badge } from '@ui/badge'
import { Banner, BannerDescription } from '@ui/banner'
import { Button } from '@ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'
import { Switch } from '@ui/switch'
import { toast } from '@ui/toast'

export const Route = createFileRoute('/services')({ component: Services })

type Draft = { id: string | null; name: string; minutes: string; price: string; color: string; active: boolean }

const COLORS = ['#2563eb', '#0f766e', '#c2410c', '#7c3aed', '#be185d', '#4d7c0f']
const draftOf = (one: Service): Draft => ({ ...one, minutes: String(one.minutes), price: one.price ?? '' })

/** What people can book. */
function Services() {
  const queryClient = useQueryClient()
  const services = useServices()
  const [draft, setDraft] = useState<Draft | null>(null)
  const update = (patch: Partial<Draft>) => setDraft((now) => now && { ...now, ...patch })
  const add = () => {
    save.reset()
    setDraft({ id: null, name: '', minutes: '60', price: '', color: COLORS[(services.data?.length ?? 0) % COLORS.length]!, active: true })
  }

  const save = useMutation({
    mutationFn: ({ id, ...body }: Draft) => (id ? call('PUT', '/api/services/:id', { params: { id }, body }) : call('POST', '/api/services', { body })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['services'] })
      void queryClient.invalidateQueries({ queryKey: ['bookings'] })
      toast.add({ title: 'Service saved', type: 'success' })
      setDraft(null)
    },
  })

  const table = useDataTable({
    schema: {
      key: 'services',
      mode: 'client',
      search: false,
      pagination: { pageSize: 50 },
      emptyState: { title: 'No services yet', description: 'Add what people can book, and how long it takes.', media: 'icon', actions: [{ key: 'add', label: 'Add service', icon: 'add' }] },
      columns: [
        { key: 'name', title: 'Service', locked: true },
        { key: 'minutes', title: 'Time' },
        { key: 'price', title: 'Price' },
        { key: 'active', title: 'State' },
      ],
    },
    data: (services.data ?? []).map((one) => ({ id: one.id, name: one.name, color: one.color, minutes: `${one.minutes} min`, price: one.price ?? '—', active: one.active })),
  })

  return (
    <PageLayout title="Services" description="What people can book." actions={<Button onClick={add}>Add service</Button>}>
      {services.isPending ? (
        <LoadingRows />
      ) : services.error ? (
        <ErrorBanner error={services.error} onRetry={() => services.refetch()} />
      ) : (
        <DataTable
          table={table}
          cells={{
            name: (value, row) => (
              <span className="flex items-center gap-2">
                <span className="size-2.5 shrink-0 rounded-full" style={{ background: String(row.color) }} />
                {String(value)}
              </span>
            ),
            active: (value) => <Badge tone={value ? 'green' : 'grey'}>{value ? 'Offered' : 'Hidden'}</Badge>,
          }}
          onEmptyAction={add}
          onRowClick={(row) => {
            const one = services.data.find((service) => service.id === row.id)
            save.reset()
            if (one) setDraft(draftOf(one))
          }}
        />
      )}
      <FormLayout
        mode="modal"
        open={draft !== null}
        onOpenChange={(open) => !open && setDraft(null)}
        title={draft?.id ? 'Service' : 'Add service'}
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
              <FieldLabel htmlFor="service-name">Name</FieldLabel>
              <Input id="service-name" value={draft.name} maxLength={120} onChange={(event) => update({ name: event.target.value })} />
            </Field>
            <div className="grid grid-cols-2 gap-4">
              <Field>
                <FieldLabel htmlFor="service-minutes">Minutes</FieldLabel>
                <Input id="service-minutes" inputMode="numeric" value={draft.minutes} onChange={(event) => update({ minutes: event.target.value })} />
              </Field>
              <Field>
                <FieldLabel htmlFor="service-price">Price (optional)</FieldLabel>
                <Input id="service-price" value={draft.price} maxLength={40} onChange={(event) => update({ price: event.target.value })} />
              </Field>
            </div>
            <Field>
              <FieldLabel>Color in the calendar</FieldLabel>
              <div className="flex gap-2" role="radiogroup" aria-label="Color in the calendar">
                {COLORS.map((color) => (
                  <button key={color} type="button" role="radio" aria-checked={draft.color === color} aria-label={color} className="size-8 rounded-full border-2 border-transparent outline-offset-2 aria-checked:outline-2 aria-checked:outline-oc-foreground" style={{ background: color }} onClick={() => update({ color })} />
                ))}
              </div>
            </Field>
            <Field orientation="horizontal">
              <Switch id="service-active" checked={draft.active} onCheckedChange={(active) => update({ active })} />
              <div>
                <FieldLabel htmlFor="service-active">Offered</FieldLabel>
                <FieldDescription>Bookings that were made stay when it is hidden.</FieldDescription>
              </div>
            </Field>
          </FieldGroup>
        ) : null}
      </FormLayout>
    </PageLayout>
  )
}

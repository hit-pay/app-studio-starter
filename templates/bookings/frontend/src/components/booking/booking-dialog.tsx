import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import type { Booking, BookingStatus } from 'backend'
import { useEffect, useState } from 'react'

import { DatePicker } from '@/components/form/date-picker'
import { Select } from '@/components/form/select'
import { FormLayout } from '@/components/layout/form-layout'
import { useConfirmationModal } from '@/components/overlays/confirmation-modal'
import { call } from '@/lib/api'
import { clock, STATUS, useServices, useTeam } from '@/lib/bookings'
import { useMay } from '@/lib/current-user'
import { Badge } from '@ui/badge'
import { Banner, BannerAction, BannerDescription, BannerTitle } from '@ui/banner'
import { Button, buttonVariants } from '@ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'
import { Textarea } from '@ui/textarea'
import { toast } from '@ui/toast'

/** What the dialog opens with: a booking, or when and with whom a new one is. */
export type BookingDraft = Booking | { id: null; startsAt: Date; memberId: string | null }

type Form = { day: Date; time: string; serviceId: string | null; memberId: string | null; customerId: string | null; customerName: string; contact: string; note: string }

function formOf(draft: BookingDraft): Form {
  const start = new Date(draft.startsAt)

  return draft.id === null
    ? { day: start, time: clock(start), serviceId: null, memberId: draft.memberId, customerId: null, customerName: '', contact: '', note: '' }
    : { ...draft, day: start, time: clock(start), contact: draft.contact ?? '', note: draft.note ?? '' }
}

export function BookingDialog({ draft, onClose }: { draft: BookingDraft | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  const confirm = useConfirmationModal()
  const maySetUp = useMay('setup')
  const [services, team] = [useServices(), useTeam()]
  const customers = useQuery({ queryKey: ['customers'], queryFn: () => call('GET', '/api/customers'), enabled: draft !== null, staleTime: 60_000 })
  const [form, setForm] = useState<Form | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setForm(draft && formOf(draft))
    setError(null)
  }, [draft])

  const old = draft?.id ? (draft as Booking) : null
  const offered = (services.data ?? []).filter((one) => one.active || one.id === old?.serviceId)
  const working = (team.data ?? []).filter((one) => one.active || one.id === old?.memberId)
  // With one choice there is nothing to choose.
  const serviceId = form?.serviceId ?? (offered.length === 1 ? offered[0]!.id : null)
  const memberId = form?.memberId ?? (working.length === 1 ? working[0]!.id : null)
  const member = working.find((one) => one.id === memberId)
  const isOff = form && member && (!member.days.includes(form.day.getDay()) || form.time < member.opens || form.time >= member.closes)
  const missing = services.data && team.data && (offered.length === 0 ? 'service' : working.length === 0 ? 'person' : null)

  const done = (message: string) => {
    void queryClient.invalidateQueries({ queryKey: ['bookings'] })
    toast.add({ title: message, type: 'success' })
    onClose()
  }
  const save = useMutation({
    mutationFn: () => {
      const { day, time, customerId, customerName, contact, note } = form!
      const [hours = 0, minutes = 0] = time.split(':').map(Number)
      const startsAt = new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, minutes).toISOString()
      const body = { serviceId, memberId, customerId, customerName, contact, note, startsAt }

      return old ? call('PUT', '/api/bookings/:id', { params: { id: old.id }, body }) : call('POST', '/api/bookings', { body })
    },
    onMutate: () => setError(null),
    onSuccess: () => done(old ? 'Booking saved' : 'Booked'),
    onError: (failure) => setError(failure.message),
  })
  const setStatus = useMutation({
    mutationFn: (status: BookingStatus) => call('PATCH', '/api/bookings/:id', { params: { id: old!.id }, body: { status } }),
    onSuccess: (saved) => done(`${saved.customerName}: ${STATUS[saved.status].label.toLowerCase()}`),
    onError: (failure) => setError(failure.message),
  })
  const update = (patch: Partial<Form>) => setForm((now) => now && { ...now, ...patch })

  return (
    <FormLayout
      mode="modal"
      size="lg"
      open={draft !== null}
      onOpenChange={(open) => !open && onClose()}
      title={old ? old.customerName : 'New booking'}
      actions={missing ? { cancel: { label: 'Close', onClick: onClose } } : { cancel: { label: 'Cancel', onClick: onClose }, save: { label: old ? 'Save' : 'Book', loading: save.isPending, onClick: () => save.mutate() } }}
    >
      {missing ? (
        <Banner>
          <BannerTitle>{missing === 'service' ? 'Add a service first' : 'Add someone to the team first'}</BannerTitle>
          <BannerDescription>
            {missing === 'service' ? 'A booking is for a service, such as a haircut of 45 minutes.' : 'A booking is with a person.'}
            {maySetUp ? '' : ' A manager can add it.'}
          </BannerDescription>
          {maySetUp ? (
            <BannerAction>
              <Link to={missing === 'service' ? '/services' : '/team'} className={buttonVariants({ variant: 'outline', size: 'sm' })}>
                {missing === 'service' ? 'Services' : 'Team'}
              </Link>
            </BannerAction>
          ) : null}
        </Banner>
      ) : form ? (
        <FieldGroup>
          {error ? (
            <Banner variant="destructive">
              <BannerDescription>{error}</BannerDescription>
            </Banner>
          ) : null}
          {old ? (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={STATUS[old.status].tone}>{STATUS[old.status].label}</Badge>
              <span className="mr-auto text-xs text-oc-muted-foreground">Booked by {old.createdBy}</span>
              {old.status === 'booked' ? (
                <>
                  <Button size="sm" variant="outline" disabled={setStatus.isPending} onClick={() => setStatus.mutate('done')}>
                    Done
                  </Button>
                  <Button size="sm" variant="outline" disabled={setStatus.isPending} onClick={() => setStatus.mutate('missed')}>
                    Did not come
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={setStatus.isPending}
                    onClick={async () => {
                      if (await confirm({ type: 'delete', title: 'Cancel this booking?', message: 'Its time becomes free for others.', confirmLabel: 'Cancel booking', cancelLabel: 'Keep it' })) setStatus.mutate('cancelled')
                    }}
                  >
                    Cancel booking
                  </Button>
                </>
              ) : (
                <Button size="sm" variant="outline" disabled={setStatus.isPending} onClick={() => setStatus.mutate('booked')}>
                  Set back to booked
                </Button>
              )}
            </div>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>Service</FieldLabel>
              <Select placeholder="Choose a service" value={serviceId} options={offered.map((one) => ({ value: one.id, label: `${one.name}, ${one.minutes} min` }))} onValueChange={(value) => update({ serviceId: value as string | null })} />
            </Field>
            <Field>
              <FieldLabel>With</FieldLabel>
              <Select placeholder="Choose a person" value={memberId} options={working.map((one) => ({ value: one.id, label: one.name }))} onValueChange={(value) => update({ memberId: value as string | null })} />
            </Field>
            <Field>
              <FieldLabel>Day</FieldLabel>
              <DatePicker selected={form.day} onSelect={(day) => day && update({ day })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="booking-time">Time</FieldLabel>
              <Input id="booking-time" type="time" value={form.time} onChange={(event) => update({ time: event.target.value })} />
            </Field>
          </div>
          {isOff ? <FieldDescription>{member.name} does not work at that time. You can still book it.</FieldDescription> : null}
          {customers.data?.length ? (
            <Field>
              <FieldLabel>Customer in HitPay</FieldLabel>
              <Select
                searchable
                placeholder="Someone new"
                value={form.customerId}
                options={customers.data.map((one) => ({ value: one.id, label: one.name, description: one.contact ?? undefined }))}
                onValueChange={(value) => {
                  const customer = customers.data.find((one) => one.id === value)
                  update({ customerId: customer?.id ?? null, ...(customer ? { customerName: customer.name, contact: customer.contact ?? '' } : {}) })
                }}
              />
            </Field>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel htmlFor="booking-name">Name</FieldLabel>
              <Input id="booking-name" value={form.customerName} maxLength={120} onChange={(event) => update({ customerName: event.target.value })} />
            </Field>
            <Field>
              <FieldLabel htmlFor="booking-contact">Email or phone</FieldLabel>
              <Input id="booking-contact" value={form.contact} maxLength={200} onChange={(event) => update({ contact: event.target.value })} />
            </Field>
          </div>
          <Field>
            <FieldLabel htmlFor="booking-note">Note (optional)</FieldLabel>
            <Textarea id="booking-note" value={form.note} maxLength={1000} onChange={(event) => update({ note: event.target.value })} />
          </Field>
        </FieldGroup>
      ) : null}
    </FormLayout>
  )
}

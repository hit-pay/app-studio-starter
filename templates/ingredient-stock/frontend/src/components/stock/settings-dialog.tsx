import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { FormLayout } from '@/components/layout/form-layout'
import { LocationSelect } from '@/components/stock/location-select'
import { call } from '@/lib/api'
import { useLocationChoice } from '@/lib/location-choice'
import { useSync } from '@/lib/sync'
import { Banner, BannerDescription } from '@ui/banner'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'
import { toast } from '@ui/toast'

/** Where online orders take stock from, and how far ahead "expiring soon" looks (managers). */
export function SettingsDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const queryClient = useQueryClient()
  const { syncNow } = useSync()
  const { locations } = useLocationChoice()
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => call('GET', '/api/settings') })
  const [form, setForm] = useState({ onlineLocationId: null as string | null, expiringDays: '3' })
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open || !settings.data) return
    setForm({ onlineLocationId: settings.data.onlineLocationId, expiringDays: String(settings.data.expiringDays) })
    setError(null)
  }, [open, settings.data])

  const save = useMutation({
    mutationFn: () => call('PUT', '/api/settings', { body: form }),
    onMutate: () => setError(null),
    onSuccess: (saved) => {
      queryClient.setQueryData(['settings'], saved)
      void queryClient.invalidateQueries({ queryKey: ['stock'] })
      toast.add({ title: 'Settings saved', type: 'success' })
      // Orders that waited for a location are counted now.
      if (saved.onlineLocationId) syncNow()
      onClose()
    },
    onError: (failure) => setError(failure.message),
  })

  return (
    <FormLayout
      mode="modal"
      size="lg"
      open={open}
      onOpenChange={(value) => !value && onClose()}
      title="Settings"
      actions={{ cancel: { label: 'Cancel', onClick: onClose }, save: { label: 'Save', loading: save.isPending, disabled: !settings.data, onClick: () => save.mutate() } }}
    >
      <FieldGroup>
        {error ? (
          <Banner variant="destructive">
            <BannerDescription>{error}</BannerDescription>
          </Banner>
        ) : null}
        <Field>
          <FieldLabel>Online orders take stock from</FieldLabel>
          <LocationSelect
            className="w-full"
            locations={locations}
            value={form.onlineLocationId}
            allLabel="No location yet"
            onChange={(onlineLocationId) => setForm((current) => ({ ...current, onlineLocationId }))}
          />
          <FieldDescription>Point of sale orders use their own location. Online orders have none, so they wait until you choose one here.</FieldDescription>
        </Field>
        <Field className="max-w-60">
          <FieldLabel htmlFor="expiring-days">Expiring soon (days)</FieldLabel>
          <Input id="expiring-days" inputMode="numeric" value={form.expiringDays} onChange={(event) => setForm((current) => ({ ...current, expiringDays: event.target.value }))} />
          <FieldDescription>Stock expiring within this many days is flagged.</FieldDescription>
        </Field>
      </FieldGroup>
    </FormLayout>
  )
}

import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Batch } from 'backend'
import { useEffect, useState } from 'react'

import { Select } from '@/components/form/select'
import { FormLayout } from '@/components/layout/form-layout'
import { LocationSelect } from '@/components/stock/location-select'
import { IngredientSelect, QuantityInput, useIngredients } from '@/components/stock/quantity-field'
import { call } from '@/lib/api'
import { useLocationChoice } from '@/lib/location-choice'
import { expiryLabel, formatQuantity, parseQuantity, WASTE_REASONS } from '@/lib/stock'
import { Banner, BannerDescription } from '@ui/banner'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'
import { toast } from '@ui/toast'

export type WasteTarget = { ingredientId: string | null; batch: Batch | null }

/** Logs stock thrown away. From a batch (an expired delivery), or from the stock that expires first. */
export function WasteDialog({ target, onClose }: { target: WasteTarget | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  const ingredients = useIngredients()
  const choice = useLocationChoice()
  const [form, setForm] = useState({ ingredientId: null as string | null, locationId: null as string | null, quantity: '', reason: 'Expired', details: '' })
  const [error, setError] = useState<string | null>(null)
  const batch = target?.batch ?? null

  useEffect(() => {
    if (!target) return
    setForm({
      ingredientId: target.batch?.ingredientId ?? target.ingredientId,
      locationId: target.batch?.locationId ?? choice.locationId,
      quantity: target.batch ? String(target.batch.remaining) : '',
      reason: target.batch?.expiresOn ? 'Expired' : 'Spoiled',
      details: '',
    })
    setError(null)
    // Filled once, when the dialog opens for a target.
  }, [target])

  const ingredient = ingredients.data?.find((item) => item.id === form.ingredientId) ?? null
  const save = useMutation({
    mutationFn: () => {
      const quantity = parseQuantity(form.quantity)
      if (!form.ingredientId) throw new Error('Choose an ingredient.')
      if (!form.locationId) throw new Error('Choose a location.')
      if (quantity === null || quantity <= 0) throw new Error('Enter how much was thrown away.')
      const reason = form.details.trim() ? `${form.reason}: ${form.details.trim()}` : form.reason
      return call('POST', '/api/stock/waste', { body: { ingredientId: form.ingredientId, locationId: form.locationId, quantity, reason, batchId: batch?.id ?? null } })
    },
    onMutate: () => setError(null),
    onSuccess: (result) => {
      for (const key of ['stock', 'batches', 'movements']) void queryClient.invalidateQueries({ queryKey: [key] })
      toast.add({ title: 'Waste logged', description: ingredient ? `${ingredient.name} is now ${formatQuantity(result.quantity, ingredient.unit)}.` : undefined, type: 'success' })
      onClose()
    },
    onError: (failure) => setError(failure.message),
  })

  return (
    <FormLayout
      mode="modal"
      size="lg"
      open={target !== null}
      onOpenChange={(value) => !value && onClose()}
      title={batch ? 'Throw away batch' : 'Log waste'}
      description={batch?.expiresOn ? `${expiryLabel(batch.expiresOn)}. Received by ${batch.receivedByName}.` : 'Stock thrown away comes off the batch that expires first.'}
      actions={{ cancel: { label: 'Cancel', onClick: onClose }, save: { label: 'Log waste', loading: save.isPending, onClick: () => save.mutate() } }}
    >
      <FieldGroup>
        {error ? (
          <Banner variant="destructive">
            <BannerDescription>{error}</BannerDescription>
          </Banner>
        ) : null}
        <Field>
          <FieldLabel>Ingredient</FieldLabel>
          <IngredientSelect ingredients={ingredients.data ?? []} value={form.ingredientId} disabled={batch !== null} onChange={(id) => setForm((current) => ({ ...current, ingredientId: id }))} />
        </Field>
        {batch ? null : (
          <Field>
            <FieldLabel>Location</FieldLabel>
            <LocationSelect className="w-full" locations={choice.locations} value={form.locationId} onChange={(locationId) => setForm((current) => ({ ...current, locationId }))} />
          </Field>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="waste-quantity">Quantity</FieldLabel>
            <QuantityInput id="waste-quantity" value={form.quantity} unit={ingredient?.unit ?? null} onChange={(quantity) => setForm((current) => ({ ...current, quantity }))} />
            {batch && ingredient ? <FieldDescription>{formatQuantity(batch.remaining, ingredient.unit)} left in this batch.</FieldDescription> : null}
          </Field>
          <Field>
            <FieldLabel>Reason</FieldLabel>
            <Select
              options={WASTE_REASONS.map((reason) => ({ value: reason, label: reason }))}
              value={form.reason}
              onValueChange={(value) => typeof value === 'string' && setForm((current) => ({ ...current, reason: value }))}
            />
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor="waste-details">Details (optional)</FieldLabel>
          <Input id="waste-details" maxLength={150} placeholder="What happened" value={form.details} onChange={(event) => setForm((current) => ({ ...current, details: event.target.value }))} />
        </Field>
      </FieldGroup>
    </FormLayout>
  )
}

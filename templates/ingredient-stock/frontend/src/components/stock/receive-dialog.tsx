import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { DatePicker } from '@/components/form/date-picker'
import { FormLayout } from '@/components/layout/form-layout'
import { LocationSelect } from '@/components/stock/location-select'
import { IngredientSelect, QuantityInput, useIngredients } from '@/components/stock/quantity-field'
import { call } from '@/lib/api'
import { useLocationChoice } from '@/lib/location-choice'
import { addDays, dayString, formatQuantity, parseQuantity } from '@/lib/stock'
import { Banner, BannerDescription } from '@ui/banner'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'
import { toast } from '@ui/toast'

/** Records a delivery: a new batch of one ingredient at one location, with its expiry date. */
export function ReceiveDialog({ open, ingredientId, onClose }: { open: boolean; ingredientId: string | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  const ingredients = useIngredients()
  const choice = useLocationChoice()
  const [form, setForm] = useState({ ingredientId: null as string | null, locationId: null as string | null, quantity: '', expires: undefined as Date | undefined, note: '' })
  const [error, setError] = useState<string | null>(null)

  const ingredient = ingredients.data?.find((item) => item.id === form.ingredientId) ?? null
  const suggestedExpiry = (id: string | null) => {
    const shelfLife = ingredients.data?.find((item) => item.id === id)?.shelfLifeDays
    return shelfLife ? addDays(new Date(), shelfLife) : undefined
  }

  useEffect(() => {
    if (!open) return
    setForm({ ingredientId, locationId: choice.locationId, quantity: '', expires: suggestedExpiry(ingredientId), note: '' })
    setError(null)
    // The expiry suggestion is read once, when the dialog opens.
  }, [open, ingredientId])

  const save = useMutation({
    mutationFn: () => {
      const quantity = parseQuantity(form.quantity)
      if (!form.ingredientId) throw new Error('Choose an ingredient.')
      if (!form.locationId) throw new Error('Choose a location.')
      if (quantity === null || quantity <= 0) throw new Error('Enter how much arrived.')
      return call('POST', '/api/stock/receive', {
        body: { ingredientId: form.ingredientId, locationId: form.locationId, quantity, expiresOn: form.expires ? dayString(form.expires) : null, note: form.note },
      })
    },
    onMutate: () => setError(null),
    onSuccess: (result) => {
      for (const key of ['stock', 'batches', 'movements']) void queryClient.invalidateQueries({ queryKey: [key] })
      toast.add({ title: 'Stock received', description: ingredient ? `${ingredient.name} at ${choice.locationName(form.locationId)} is now ${formatQuantity(result.quantity, ingredient.unit)}.` : undefined, type: 'success' })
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
      title="Receive stock"
      description="A delivery or stock made in the kitchen. Each one keeps its own expiry date."
      actions={{ cancel: { label: 'Cancel', onClick: onClose }, save: { label: 'Receive', loading: save.isPending, onClick: () => save.mutate() } }}
    >
      <FieldGroup>
        {error ? (
          <Banner variant="destructive">
            <BannerDescription>{error}</BannerDescription>
          </Banner>
        ) : null}
        <Field>
          <FieldLabel>Ingredient</FieldLabel>
          <IngredientSelect
            ingredients={ingredients.data ?? []}
            value={form.ingredientId}
            onChange={(id) => setForm((current) => ({ ...current, ingredientId: id, expires: suggestedExpiry(id) }))}
          />
        </Field>
        <Field>
          <FieldLabel>Location</FieldLabel>
          <LocationSelect className="w-full" locations={choice.locations} value={form.locationId} onChange={(locationId) => setForm((current) => ({ ...current, locationId }))} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field>
            <FieldLabel htmlFor="receive-quantity">Quantity</FieldLabel>
            <QuantityInput id="receive-quantity" value={form.quantity} unit={ingredient?.unit ?? null} onChange={(quantity) => setForm((current) => ({ ...current, quantity }))} />
          </Field>
          <Field>
            <FieldLabel>Expiry date</FieldLabel>
            <DatePicker
              selected={form.expires}
              placeholder="Does not expire"
              disabled={{ before: new Date() }}
              onSelect={(expires) => setForm((current) => ({ ...current, expires }))}
            />
            <FieldDescription>{ingredient?.shelfLifeDays ? `Suggested from a shelf life of ${ingredient.shelfLifeDays} days.` : 'Leave empty if it does not expire.'}</FieldDescription>
          </Field>
        </div>
        <Field>
          <FieldLabel htmlFor="receive-note">Note (optional)</FieldLabel>
          <Input id="receive-note" maxLength={200} placeholder="Supplier, invoice number…" value={form.note} onChange={(event) => setForm((current) => ({ ...current, note: event.target.value }))} />
        </Field>
      </FieldGroup>
    </FormLayout>
  )
}

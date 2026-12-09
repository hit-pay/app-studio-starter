import { useMutation, useQueryClient } from '@tanstack/react-query'
import type { Ingredient } from 'backend'
import { useEffect, useState } from 'react'

import { Select } from '@/components/form/select'
import { FormLayout } from '@/components/layout/form-layout'
import { useConfirmationModal } from '@/components/overlays/confirmation-modal'
import { QuantityInput } from '@/components/stock/quantity-field'
import { call } from '@/lib/api'
import { parseQuantity, UNITS } from '@/lib/stock'
import { Banner, BannerDescription } from '@ui/banner'
import { Button } from '@ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@ui/field'
import { Input } from '@ui/input'
import { toast } from '@ui/toast'

export type IngredientDraft = { id: string | null; name: string; unit: string; minQuantity: string; shelfLifeDays: string; recipeCount: number }

export const NEW_INGREDIENT: IngredientDraft = { id: null, name: '', unit: 'g', minQuantity: '', shelfLifeDays: '', recipeCount: 0 }

export function draftFrom(ingredient: Ingredient): IngredientDraft {
  return {
    id: ingredient.id,
    name: ingredient.name,
    unit: ingredient.unit,
    minQuantity: ingredient.minQuantity ? String(ingredient.minQuantity) : '',
    shelfLifeDays: ingredient.shelfLifeDays ? String(ingredient.shelfLifeDays) : '',
    recipeCount: ingredient.recipeCount,
  }
}

/** Adds or changes one ingredient (managers). */
export function IngredientDialog({ draft, onClose }: { draft: IngredientDraft | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  const confirm = useConfirmationModal()
  const [form, setForm] = useState<IngredientDraft | null>(draft)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    setForm(draft)
    setError(null)
  }, [draft])

  const done = (message: string) => {
    for (const key of ['ingredients', 'stock']) void queryClient.invalidateQueries({ queryKey: [key] })
    toast.add({ title: message, type: 'success' })
    onClose()
  }

  const save = useMutation({
    mutationFn: () => {
      const value = form!
      const minQuantity = value.minQuantity.trim() === '' ? 0 : parseQuantity(value.minQuantity)
      if (minQuantity === null) throw new Error('Low stock level must be a number.')
      const body = { name: value.name, unit: value.unit, minQuantity, shelfLifeDays: value.shelfLifeDays.trim() || null }
      return value.id ? call('PUT', '/api/ingredients/:id', { params: { id: value.id }, body }) : call('POST', '/api/ingredients', { body })
    },
    onMutate: () => setError(null),
    onSuccess: () => done(form?.id ? 'Ingredient saved' : 'Ingredient added'),
    onError: (failure) => setError(failure.message),
  })

  const remove = useMutation({
    mutationFn: () => call('DELETE', '/api/ingredients/:id', { params: { id: form!.id! } }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['products'] })
      done('Ingredient removed')
    },
    onError: (failure) => setError(failure.message),
  })

  const update = (patch: Partial<IngredientDraft>) => setForm((current) => (current ? { ...current, ...patch } : current))

  return (
    <FormLayout
      mode="modal"
      size="lg"
      open={form !== null}
      onOpenChange={(open) => !open && onClose()}
      title={form?.id ? 'Edit ingredient' : 'Add ingredient'}
      actions={{
        cancel: { label: 'Cancel', onClick: onClose },
        save: { label: form?.id ? 'Save' : 'Add ingredient', loading: save.isPending, onClick: () => save.mutate() },
      }}
    >
      {form ? (
        <FieldGroup>
          {error ? (
            <Banner variant="destructive">
              <BannerDescription>{error}</BannerDescription>
            </Banner>
          ) : null}
          <Field>
            <FieldLabel htmlFor="ingredient-name">Name</FieldLabel>
            <Input id="ingredient-name" maxLength={80} placeholder="Butter" value={form.name} onChange={(event) => update({ name: event.target.value })} />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field>
              <FieldLabel>Unit</FieldLabel>
              <Select options={UNITS.map((unit) => ({ value: unit, label: unit }))} value={form.unit} onValueChange={(value) => typeof value === 'string' && update({ unit: value })} />
              <FieldDescription>Stock, recipes and counts all use it.</FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor="ingredient-min">Low stock level</FieldLabel>
              <QuantityInput id="ingredient-min" value={form.minQuantity} unit={form.unit} onChange={(minQuantity) => update({ minQuantity })} />
              <FieldDescription>A location at or below this shows as low.</FieldDescription>
            </Field>
          </div>
          <Field className="max-w-60">
            <FieldLabel htmlFor="ingredient-shelf-life">Shelf life in days (optional)</FieldLabel>
            <Input id="ingredient-shelf-life" inputMode="numeric" placeholder="Does not expire" value={form.shelfLifeDays} onChange={(event) => update({ shelfLifeDays: event.target.value })} />
            <FieldDescription>Suggests the expiry date when stock arrives.</FieldDescription>
          </Field>
          {form.id ? (
            <div>
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={remove.isPending}
                onClick={async () => {
                  const yes = await confirm({
                    type: 'delete',
                    title: `Remove ${form.name}?`,
                    message: form.recipeCount
                      ? `It comes out of ${form.recipeCount} ${form.recipeCount === 1 ? 'recipe' : 'recipes'}, so sales stop using it. Its history stays.`
                      : 'Its history stays.',
                    confirmLabel: 'Remove',
                  })
                  if (yes) remove.mutate()
                }}
              >
                Remove ingredient
              </Button>
            </div>
          ) : null}
        </FieldGroup>
      ) : null}
    </FormLayout>
  )
}

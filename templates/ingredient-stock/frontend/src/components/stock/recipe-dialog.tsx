import { CloseRegular } from '@mingcute/react/core-regular'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { Product } from 'backend'
import { useEffect, useState } from 'react'

import { Select } from '@/components/form/select'
import { FormLayout } from '@/components/layout/form-layout'
import { IngredientSelect, QuantityInput, useIngredients } from '@/components/stock/quantity-field'
import { ErrorBanner, LoadingRows } from '@/components/stock/states'
import { call } from '@/lib/api'
import { parseQuantity } from '@/lib/stock'
import { Banner, BannerDescription } from '@ui/banner'
import { Button } from '@ui/button'
import { Field, FieldDescription, FieldGroup, FieldLabel } from '@ui/field'
import { toast } from '@ui/toast'

type Line = { key: string; ingredientId: string | null; quantity: string }

const ALL = 'all'

function newLine(): Line {
  return { key: crypto.randomUUID(), ingredientId: null, quantity: '' }
}

/** What one unit of a HitPay product uses, for every variation or for one variation (managers). */
export function RecipeDialog({ product, onClose }: { product: Product | null; onClose: () => void }) {
  const queryClient = useQueryClient()
  const ingredients = useIngredients()
  const [scope, setScope] = useState<string>(ALL)
  const [lines, setLines] = useState<Line[]>([newLine()])
  const [error, setError] = useState<string | null>(null)

  const recipes = useQuery({
    queryKey: ['recipe', product?.id],
    enabled: product !== null,
    queryFn: () => call('GET', '/api/recipes/:productId', { params: { productId: product!.id } }),
  })

  useEffect(() => {
    setScope(ALL)
    setError(null)
  }, [product])

  // The lines of the recipe in scope, or one empty line to start from.
  useEffect(() => {
    if (!recipes.data) return
    const variationId = scope === ALL ? null : scope
    const recipe = recipes.data.find((item) => item.variationId === variationId)
    setLines(recipe ? recipe.lines.map((line) => ({ key: crypto.randomUUID(), ingredientId: line.ingredientId, quantity: String(line.quantity) })) : [newLine()])
  }, [recipes.data, scope])

  const save = useMutation({
    mutationFn: () => {
      const filled = lines.filter((line) => line.ingredientId || line.quantity.trim())
      const body = filled.map((line) => {
        const quantity = parseQuantity(line.quantity)
        if (!line.ingredientId) throw new Error('Choose an ingredient on every line.')
        if (quantity === null || quantity <= 0) throw new Error('Enter how much of each ingredient one unit uses.')
        return { ingredientId: line.ingredientId, quantity }
      })
      return call('PUT', '/api/recipes/:productId', {
        params: { productId: product!.id },
        body: { productName: product!.name, variationId: scope === ALL ? null : scope, lines: body },
      })
    },
    onMutate: () => setError(null),
    onSuccess: (saved) => {
      queryClient.setQueryData(['recipe', product?.id], saved)
      for (const key of ['products', 'ingredients', 'sync-status']) void queryClient.invalidateQueries({ queryKey: [key] })
      toast.add({ title: 'Recipe saved', type: 'success' })
      onClose()
    },
    onError: (failure) => setError(failure.message),
  })

  const ownRecipe = new Set((recipes.data ?? []).map((recipe) => recipe.variationId))
  const scopeOptions = [
    { value: ALL, label: 'Every variation', description: 'Unless a variation has its own recipe' },
    ...(product?.variations ?? []).map((variation) => ({
      value: variation.id,
      label: variation.label,
      description: ownRecipe.has(variation.id) ? 'Has its own recipe' : 'Uses the recipe for every variation',
    })),
  ]
  const unitOf = (id: string | null) => ingredients.data?.find((item) => item.id === id)?.unit ?? null
  const update = (key: string, patch: Partial<Line>) => setLines((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)))
  const noIngredients = ingredients.data?.length === 0

  return (
    <FormLayout
      mode="modal"
      size="lg"
      open={product !== null}
      onOpenChange={(open) => !open && onClose()}
      title={product ? `Recipe for ${product.name}` : 'Recipe'}
      description="How much of each ingredient one sold unit uses. A completed HitPay order takes this from its location's stock."
      actions={{
        cancel: { label: 'Cancel', onClick: onClose },
        save: { label: 'Save recipe', loading: save.isPending, disabled: !recipes.data || noIngredients, onClick: () => save.mutate() },
      }}
    >
      {recipes.isPending || ingredients.isPending ? (
        <LoadingRows rows={2} />
      ) : recipes.error ? (
        <ErrorBanner error={recipes.error} onRetry={() => recipes.refetch()} />
      ) : (
        <FieldGroup>
          {error ? (
            <Banner variant="destructive">
              <BannerDescription>{error}</BannerDescription>
            </Banner>
          ) : null}
          {noIngredients ? (
            <Banner variant="warning">
              <BannerDescription>Add ingredients first, on the Ingredients page.</BannerDescription>
            </Banner>
          ) : null}
          {product && product.variations.length > 0 ? (
            <Field>
              <FieldLabel>Recipe for</FieldLabel>
              <Select options={scopeOptions} value={scope} onValueChange={(value) => typeof value === 'string' && setScope(value)} />
            </Field>
          ) : null}

          <Field>
            <FieldLabel>Ingredients per unit sold</FieldLabel>
            <div className="flex flex-col gap-2">
              {lines.map((line) => (
                <div key={line.key} className="grid grid-cols-[minmax(0,1fr)_9rem_auto] items-center gap-2">
                  <IngredientSelect
                    ingredients={ingredients.data ?? []}
                    value={line.ingredientId}
                    exclude={lines.map((item) => item.ingredientId).filter((id): id is string => id !== null)}
                    onChange={(ingredientId) => update(line.key, { ingredientId })}
                  />
                  <QuantityInput value={line.quantity} unit={unitOf(line.ingredientId)} onChange={(quantity) => update(line.key, { quantity })} />
                  <Button
                    variant="ghost"
                    size="sm"
                    iconOnly
                    aria-label="Remove ingredient"
                    onClick={() => setLines((current) => (current.length === 1 ? [newLine()] : current.filter((item) => item.key !== line.key)))}
                  >
                    <CloseRegular />
                  </Button>
                </div>
              ))}
            </div>
            <div>
              <Button variant="outline" size="sm" disabled={noIngredients} onClick={() => setLines((current) => [...current, newLine()])}>
                Add ingredient
              </Button>
            </div>
            <FieldDescription>Save with no ingredients to remove this recipe.</FieldDescription>
          </Field>
        </FieldGroup>
      )}
    </FormLayout>
  )
}

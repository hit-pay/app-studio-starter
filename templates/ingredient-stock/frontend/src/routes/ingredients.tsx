import { useMutation, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import { useState } from 'react'

import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { PageLayout } from '@/components/layout/page-layout'
import { useConfirmationModal } from '@/components/overlays/confirmation-modal'
import { draftFrom, IngredientDialog, NEW_INGREDIENT, type IngredientDraft } from '@/components/stock/ingredient-dialog'
import { useIngredients } from '@/components/stock/quantity-field'
import { ErrorBanner, LoadingRows } from '@/components/stock/states'
import { call } from '@/lib/api'
import { formatQuantity } from '@/lib/stock'
import { Button } from '@ui/button'
import { toast } from '@ui/toast'

export const Route = createFileRoute('/ingredients')({ component: Ingredients })

/** The ingredients the business keeps, their unit, low stock level and shelf life (managers). */
function Ingredients() {
  const queryClient = useQueryClient()
  const confirm = useConfirmationModal()
  const ingredients = useIngredients()
  const [draft, setDraft] = useState<IngredientDraft | null>(null)

  const remove = useMutation({
    mutationFn: (id: string) => call('DELETE', '/api/ingredients/:id', { params: { id } }),
    onSuccess: () => {
      for (const key of ['ingredients', 'stock', 'products']) void queryClient.invalidateQueries({ queryKey: [key] })
      toast.add({ title: 'Ingredient removed', type: 'success' })
    },
    onError: (failure) => toast.add({ title: 'Could not remove', description: failure.message, type: 'error' }),
  })

  const table = useDataTable({
    schema: {
      key: 'ingredients',
      mode: 'client',
      search: { placeholder: 'Search ingredients' },
      rowActions: ['edit', 'delete'],
      pagination: { pageSize: 50 },
      emptyState: {
        title: 'No ingredients yet',
        description: 'Add what your kitchen keeps: flour, butter, milk…',
        media: 'icon',
        actions: [{ key: 'add', label: 'Add ingredient', icon: 'add' }],
      },
      columns: [
        { key: 'name', title: 'Ingredient', locked: true },
        { key: 'unit', title: 'Unit', search: false },
        { key: 'minimum', title: 'Low at', search: false },
        { key: 'shelfLife', title: 'Shelf life', search: false },
        { key: 'recipes', title: 'Used in', search: false },
      ],
    },
    data: (ingredients.data ?? []).map((ingredient) => ({
      id: ingredient.id,
      name: ingredient.name,
      unit: ingredient.unit,
      minimum: ingredient.minQuantity ? formatQuantity(ingredient.minQuantity, ingredient.unit) : '—',
      shelfLife: ingredient.shelfLifeDays ? `${ingredient.shelfLifeDays} ${ingredient.shelfLifeDays === 1 ? 'day' : 'days'}` : 'Does not expire',
      recipes: ingredient.recipeCount ? `${ingredient.recipeCount} ${ingredient.recipeCount === 1 ? 'recipe' : 'recipes'}` : 'No recipes',
    })),
  })

  const open = (id: string) => {
    const ingredient = ingredients.data?.find((item) => item.id === id)
    if (ingredient) setDraft(draftFrom(ingredient))
  }

  return (
    <PageLayout
      title="Ingredients"
      description="What the business keeps. Stock of each is per location."
      actions={<Button onClick={() => setDraft(NEW_INGREDIENT)}>Add ingredient</Button>}
    >
      {ingredients.isPending ? (
        <LoadingRows rows={5} />
      ) : ingredients.error ? (
        <ErrorBanner error={ingredients.error} onRetry={() => ingredients.refetch()} />
      ) : (
        <DataTable
          table={table}
          onRowClick={(row) => open(row.id)}
          onEmptyAction={() => setDraft(NEW_INGREDIENT)}
          onRowAction={async (action, row) => {
            if (action === 'edit') return open(row.id)
            const ingredient = ingredients.data?.find((item) => item.id === row.id)
            if (!ingredient) return
            const yes = await confirm({
              type: 'delete',
              title: `Remove ${ingredient.name}?`,
              message: ingredient.recipeCount
                ? `It comes out of ${ingredient.recipeCount} ${ingredient.recipeCount === 1 ? 'recipe' : 'recipes'}, so sales stop using it. Its history stays.`
                : 'Its history stays.',
              confirmLabel: 'Remove',
            })
            if (yes) remove.mutate(ingredient.id)
          }}
        />
      )}
      <IngredientDialog draft={draft} onClose={() => setDraft(null)} />
    </PageLayout>
  )
}

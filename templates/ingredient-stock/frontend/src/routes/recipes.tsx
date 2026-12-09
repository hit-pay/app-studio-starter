import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { Product } from 'backend'
import { useState } from 'react'

import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { PageLayout } from '@/components/layout/page-layout'
import { RecipeDialog } from '@/components/stock/recipe-dialog'
import { ErrorBanner, LoadingRows, WaitingForAccess } from '@/components/stock/states'
import { call } from '@/lib/api'
import { Badge } from '@ui/badge'

export const Route = createFileRoute('/recipes')({ component: Recipes })

const PAGE_SIZE = 20

/** How far a product's recipes go: none, every variation, or some variations only. */
function coverage(product: Product): { label: string; tone: 'green' | 'orange' | 'grey' } {
  if (product.recipes.length === 0) return { label: 'No recipe', tone: 'grey' }
  if (product.recipes.includes(null) || product.variations.length === 0) return { label: 'Recipe set', tone: 'green' }
  const own = product.recipes.length
  return own >= product.variations.length ? { label: 'Recipe set', tone: 'green' } : { label: `${own} of ${product.variations.length} variations`, tone: 'orange' }
}

/** HitPay products and their recipes: what one sold unit takes from stock (managers). */
function Recipes() {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Product | null>(null)

  const products = useQuery({
    queryKey: ['products', page, search],
    placeholderData: keepPreviousData,
    queryFn: () => call('GET', '/api/products', { query: { page, search: search || null } }),
  })
  const ready = products.data?.status === 'ready' ? products.data : null

  const table = useDataTable({
    schema: {
      key: 'products',
      mode: 'server',
      search: { placeholder: 'Search products', debounceMs: 400 },
      pagination: { pageSize: PAGE_SIZE, pageSizes: [PAGE_SIZE] },
      emptyState: { title: 'No products found', description: 'Products you sell in HitPay show here.', media: 'search' },
      columns: [
        { key: 'name', title: 'Product', locked: true },
        { key: 'variations', title: 'Variations' },
        { key: 'recipe', title: 'Recipe' },
      ],
    },
    data: (ready?.products ?? []).map((product) => ({
      id: product.id,
      name: product.name,
      variations: product.variations.length ? product.variations.map((variation) => variation.label).join(', ') : '—',
      recipe: product.id,
      product,
    })),
    total: ready?.total ?? 0,
    onQueryChange: (query, change) => {
      setPage(change.key === 'search' ? 1 : query.page)
      setSearch(query.search.trim())
    },
  })

  return (
    <PageLayout title="Recipes" description="How much of each ingredient one sold unit of a HitPay product uses.">
      {products.isPending ? (
        <LoadingRows rows={5} />
      ) : products.error ? (
        <ErrorBanner error={products.error} onRetry={() => products.refetch()} />
      ) : products.data.status === 'waiting' ? (
        <WaitingForAccess integration="HitPay" purpose="Recipes are set on the products you sell in HitPay." />
      ) : (
        <DataTable
          table={table}
          onRowClick={(row) => setEditing(row.product as Product)}
          cells={{
            recipe: (_, row) => {
              const { label, tone } = coverage(row.product as Product)
              return <Badge tone={tone}>{label}</Badge>
            },
          }}
        />
      )}
      <RecipeDialog product={editing} onClose={() => setEditing(null)} />
    </PageLayout>
  )
}

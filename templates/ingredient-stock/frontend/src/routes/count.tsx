import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { StockRow } from 'backend'
import { useEffect, useState } from 'react'

import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { PageLayout } from '@/components/layout/page-layout'
import { useConfirmationModal } from '@/components/overlays/confirmation-modal'
import { LocationSelect } from '@/components/stock/location-select'
import { QuantityInput } from '@/components/stock/quantity-field'
import { ErrorBanner, LoadingRows } from '@/components/stock/states'
import { call } from '@/lib/api'
import { useLocationChoice } from '@/lib/location-choice'
import { formatChange, formatQuantity, parseQuantity, today } from '@/lib/stock'
import { Badge } from '@ui/badge'
import { Banner, BannerDescription } from '@ui/banner'
import { Button } from '@ui/button'
import { Field, FieldLabel } from '@ui/field'
import { Textarea } from '@ui/textarea'
import { toast } from '@ui/toast'

export const Route = createFileRoute('/count')({ component: Count })

/** A stock count: staff type what they find, the page shows the difference, and saving corrects the stock. */
function Count() {
  const queryClient = useQueryClient()
  const confirm = useConfirmationModal()
  const choice = useLocationChoice()
  const [counted, setCounted] = useState<Record<string, string>>({})
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)

  const query = { locationId: choice.locationId, today: today() }
  const stock = useQuery({
    queryKey: ['stock', query],
    enabled: choice.locationId !== null,
    queryFn: () => call('GET', '/api/stock', { query }),
  })
  // A new location starts a new count.
  useEffect(() => {
    setCounted({})
    setNote('')
    setError(null)
  }, [choice.locationId])

  const rows = stock.data?.rows ?? []
  const filled = rows.flatMap((row) => {
    const value = parseQuantity(counted[row.ingredientId] ?? '')
    return value === null ? [] : [{ row, value, difference: Math.round((value - row.quantity) * 1000) / 1000 }]
  })
  const invalid = rows.some((row) => {
    const text = counted[row.ingredientId] ?? ''
    const value = parseQuantity(text)
    return text.trim() !== '' && (value === null || value < 0)
  })
  const changed = filled.filter((line) => line.difference !== 0)

  const save = useMutation({
    mutationFn: () =>
      call('POST', '/api/stock/counts', {
        body: { locationId: choice.locationId, note, lines: filled.map((line) => ({ ingredientId: line.row.ingredientId, counted: line.value })) },
      }),
    onMutate: () => setError(null),
    onSuccess: (result) => {
      for (const key of ['stock', 'batches', 'movements']) void queryClient.invalidateQueries({ queryKey: [key] })
      toast.add({
        title: 'Count saved',
        description: result.changed ? `${result.changed} of ${result.counted} ingredients corrected.` : `All ${result.counted} ingredients matched.`,
        type: 'success',
      })
      setCounted({})
      setNote('')
    },
    onError: (failure) => setError(failure.message),
  })

  const submit = async () => {
    if (invalid) return setError('Counts must be numbers of zero or more.')
    const yes = await confirm({
      type: 'question',
      title: `Save the count at ${choice.locationName(choice.locationId)}?`,
      message: changed.length
        ? `${changed.length} ${changed.length === 1 ? 'ingredient changes' : 'ingredients change'} to what you counted. The rest already match.`
        : 'Everything you counted matches the stock.',
      confirmLabel: 'Save count',
    })
    if (yes) save.mutate()
  }

  const table = useDataTable({
    schema: {
      key: 'count',
      mode: 'client',
      search: { placeholder: 'Search ingredients' },
      pagination: { pageSize: 100, pageSizes: [50, 100] },
      emptyState: { title: 'Nothing to count', description: 'Ingredients a manager adds appear here.', media: 'icon' },
      columns: [
        { key: 'name', title: 'Ingredient', locked: true },
        { key: 'expected', title: 'Expected', search: false },
        { key: 'counted', title: 'Counted', search: false },
        { key: 'difference', title: 'Difference', search: false },
      ],
    },
    data: rows.map((row) => ({ id: row.ingredientId, name: row.name, expected: formatQuantity(row.quantity, row.unit), counted: '', difference: '', row })),
  })

  return (
    <PageLayout
      title="Count stock"
      description="Count what is on the shelf. Saving sets the stock to what you found and records the difference."
      actions={<LocationSelect locations={choice.locations} value={choice.locationId} onChange={choice.setLocationId} />}
    >
      <div className="flex flex-col gap-6">
        {error ? (
          <Banner variant="destructive">
            <BannerDescription>{error}</BannerDescription>
          </Banner>
        ) : null}
        {stock.isPending ? (
          <LoadingRows rows={6} />
        ) : stock.error ? (
          <ErrorBanner error={stock.error} onRetry={() => stock.refetch()} />
        ) : (
          <DataTable
            table={table}
            cells={{
              counted: (_, item) => {
                const row = item.row as StockRow
                const text = counted[row.ingredientId] ?? ''
                const value = parseQuantity(text)
                return (
                  <div className="w-36 py-1" onClick={(event) => event.stopPropagation()}>
                    <QuantityInput
                      value={text}
                      unit={row.unit}
                      invalid={text.trim() !== '' && (value === null || value < 0)}
                      onChange={(next) => setCounted((current) => ({ ...current, [row.ingredientId]: next }))}
                    />
                  </div>
                )
              },
              difference: (_, item) => {
                const row = item.row as StockRow
                const line = filled.find((entry) => entry.row.ingredientId === row.ingredientId)
                if (!line) return <span className="text-sm text-oc-muted-foreground">Not counted</span>
                if (line.difference === 0) return <Badge tone="green">Matches</Badge>
                return <Badge tone={line.difference < 0 ? 'red' : 'blue'}>{formatChange(line.difference, row.unit)}</Badge>
              },
            }}
          />
        )}

        {rows.length > 0 ? (
          <div className="flex flex-col gap-4 rounded-xl border border-oc-border p-4">
            <Field>
              <FieldLabel htmlFor="count-note">Note (optional)</FieldLabel>
              <Textarea id="count-note" maxLength={300} placeholder="End of day count, freezer only…" value={note} onChange={(event) => setNote(event.target.value)} />
            </Field>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <span className="text-sm text-oc-muted-foreground">
                {filled.length} of {rows.length} counted{changed.length ? `, ${changed.length} different from expected` : ''}. Ingredients you leave empty keep their stock.
              </span>
              <div className="flex gap-2">
                <Button variant="outline" disabled={filled.length === 0 || save.isPending} onClick={() => setCounted({})}>
                  Clear
                </Button>
                <Button disabled={filled.length === 0 || save.isPending} onClick={() => void submit()}>
                  {save.isPending ? 'Saving…' : 'Save count'}
                </Button>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </PageLayout>
  )
}

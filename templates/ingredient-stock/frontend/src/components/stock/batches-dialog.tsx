import { useQuery } from '@tanstack/react-query'
import type { Batch, StockRow } from 'backend'

import { ExpiryBadge, StockBadge } from '@/components/stock/badges'
import { ErrorBanner, LoadingRows } from '@/components/stock/states'
import { call } from '@/lib/api'
import { useLocationChoice } from '@/lib/location-choice'
import { formatDateTime, formatQuantity } from '@/lib/stock'
import { Button } from '@ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@ui/dialog'

/** One ingredient at the chosen location: its stock and the batches it is made of, with a way to throw one away. */
export function BatchesDialog({
  row,
  expiringDays,
  onClose,
  onReceive,
  onWaste,
}: {
  row: StockRow | null
  expiringDays: number
  onClose: () => void
  onReceive: (ingredientId: string) => void
  onWaste: (ingredientId: string, batch: Batch | null) => void
}) {
  const { locationId, locationName } = useLocationChoice()
  const query = { locationId, ingredientId: row?.ingredientId ?? null }
  const batches = useQuery({
    queryKey: ['batches', query],
    enabled: row !== null && locationId !== null,
    queryFn: () => call('GET', '/api/stock/batches', { query }),
  })
  const inBatches = (batches.data ?? []).reduce((sum, batch) => sum + batch.remaining, 0)
  const untracked = row ? Math.round((row.quantity - inBatches) * 1000) / 1000 : 0

  return (
    <Dialog open={row !== null} onOpenChange={(value) => !value && onClose()}>
      <DialogContent size="lg" className="flex max-h-[80vh] flex-col gap-0 overflow-hidden p-0">
        <div className="shrink-0 border-b border-oc-border px-5 py-4 pr-12">
          <DialogTitle>{row ? row.name : 'Ingredient'}</DialogTitle>
          <DialogDescription className="mt-2">At {locationName(locationId)}. Sales and waste take from the batch that expires first.</DialogDescription>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
          {row ? (
            <div className="flex flex-col gap-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="text-2xl font-semibold text-oc-foreground">{formatQuantity(row.quantity, row.unit)}</span>
                  <StockBadge status={row.status} />
                </div>
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" onClick={() => onWaste(row.ingredientId, null)}>
                    Log waste
                  </Button>
                  <Button size="sm" onClick={() => onReceive(row.ingredientId)}>
                    Receive stock
                  </Button>
                </div>
              </div>
              <p className="text-sm text-oc-muted-foreground">Low stock alert at {formatQuantity(row.minQuantity, row.unit)}.</p>

              {batches.isPending ? (
                <LoadingRows rows={2} />
              ) : batches.error ? (
                <ErrorBanner error={batches.error} onRetry={() => batches.refetch()} />
              ) : batches.data.length === 0 ? (
                <p className="rounded-xl border border-oc-border px-4 py-6 text-center text-sm text-oc-muted-foreground">No batches with stock left. Receive stock to start one.</p>
              ) : (
                <ul className="flex flex-col divide-y divide-oc-border rounded-xl border border-oc-border">
                  {batches.data.map((batch) => (
                    <li key={batch.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="flex min-w-0 flex-col gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-oc-foreground">
                            {formatQuantity(batch.remaining, row.unit)}
                            <span className="font-normal text-oc-muted-foreground"> of {formatQuantity(batch.quantity, row.unit)}</span>
                          </span>
                          <ExpiryBadge day={batch.expiresOn} soonDays={expiringDays} />
                        </div>
                        <span className="truncate text-xs text-oc-muted-foreground">
                          Received {formatDateTime(batch.receivedAt)} by {batch.receivedByName}
                          {batch.note ? ` · ${batch.note}` : ''}
                        </span>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => onWaste(row.ingredientId, batch)}>
                        Throw away
                      </Button>
                    </li>
                  ))}
                </ul>
              )}
              {batches.data && untracked !== 0 ? (
                <p className="text-sm text-oc-muted-foreground">
                  {untracked > 0
                    ? `${formatQuantity(untracked, row.unit)} is not in a batch, from a count that found more than expected.`
                    : `Sales and counts have used ${formatQuantity(-untracked, row.unit)} more than was received. Count this ingredient to correct it.`}
                </p>
              ) : null}
            </div>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}

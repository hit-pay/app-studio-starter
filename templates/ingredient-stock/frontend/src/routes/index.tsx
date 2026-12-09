import { Alarm1Regular, PackageRegular, Refresh1Regular, WarningRegular } from '@mingcute/react/core-regular'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute } from '@tanstack/react-router'
import type { Batch, StockRow } from 'backend'
import { useState } from 'react'

import { DataTable, useDataTable } from '@/components/displaying-data/data-table'
import { MetricCard } from '@/components/displaying-data/metric-card'
import { PageLayout } from '@/components/layout/page-layout'
import { ExpiryBadge, StockBadge } from '@/components/stock/badges'
import { BatchesDialog } from '@/components/stock/batches-dialog'
import { LocationSelect } from '@/components/stock/location-select'
import { ReceiveDialog } from '@/components/stock/receive-dialog'
import { SettingsDialog } from '@/components/stock/settings-dialog'
import { ErrorBanner, LoadingRows } from '@/components/stock/states'
import { SyncBanners } from '@/components/stock/sync-banners'
import { WasteDialog, type WasteTarget } from '@/components/stock/waste-dialog'
import { call } from '@/lib/api'
import { useLocationChoice } from '@/lib/location-choice'
import { formatQuantity, STATUS_LABEL, timeAgo, today, useIsManager } from '@/lib/stock'
import { useSync, useSyncStatus } from '@/lib/sync'
import { Banner, BannerDescription, BannerTitle } from '@ui/banner'
import { Button } from '@ui/button'

export const Route = createFileRoute('/')({ component: Stock })

function Stock() {
  const manager = useIsManager()
  const choice = useLocationChoice()
  const { state, syncNow } = useSync()
  const syncStatus = useSyncStatus()
  const [receiving, setReceiving] = useState<{ ingredientId: string | null } | null>(null)
  const [wasting, setWasting] = useState<WasteTarget | null>(null)
  const [detail, setDetail] = useState<StockRow | null>(null)
  const [settingsOpen, setSettingsOpen] = useState(false)

  const query = { locationId: choice.locationId, today: today() }
  const stock = useQuery({
    queryKey: ['stock', query],
    enabled: choice.locationId !== null,
    queryFn: () => call('GET', '/api/stock', { query }),
  })
  const rows = stock.data?.rows ?? []
  const expiringDays = stock.data?.expiringDays ?? 3
  const low = rows.filter((row) => row.status !== 'ok').length
  const expiring = rows.filter((row) => row.expiringQuantity > 0 || row.expiredQuantity > 0).length

  const table = useDataTable({
    schema: {
      key: 'stock',
      mode: 'client',
      search: { placeholder: 'Search ingredients' },
      tabKey: 'statusLabel',
      tabs: [
        { key: 'all', title: 'All' },
        { key: 'low', title: 'Low', value: STATUS_LABEL.low },
        { key: 'out', title: 'Out of stock', value: STATUS_LABEL.out },
      ],
      sort: { fields: [{ key: 'name', title: 'Ingredient' }, { key: 'quantity', title: 'On hand' }], defaultKey: 'name', defaultDir: 'asc' },
      pagination: { pageSize: 50 },
      emptyState: manager
        ? { title: 'No ingredients yet', description: 'Add the ingredients you keep, then give your products recipes.', media: 'icon' }
        : { title: 'No ingredients yet', description: 'A manager adds the ingredients this business keeps.', media: 'icon' },
      columns: [
        { key: 'name', title: 'Ingredient', locked: true },
        { key: 'onHand', title: 'On hand', search: false },
        { key: 'minimum', title: 'Low at', search: false },
        { key: 'expiry', title: 'Next expiry', search: false },
        { key: 'statusLabel', title: 'Status', search: false },
      ],
    },
    data: rows.map((row) => ({
      id: row.ingredientId,
      name: row.name,
      quantity: row.quantity,
      onHand: formatQuantity(row.quantity, row.unit),
      minimum: row.minQuantity ? formatQuantity(row.minQuantity, row.unit) : '—',
      expiry: row.nextExpiry,
      statusLabel: STATUS_LABEL[row.status],
      row,
    })),
  })

  const lastSynced = syncStatus.data?.lastSyncedAt
  return (
    <PageLayout
      title="Stock"
      description="What each location has on hand. Completed HitPay orders take their recipe's ingredients."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          <LocationSelect locations={choice.locations} value={choice.locationId} onChange={choice.setLocationId} />
          {manager ? (
            <Button variant="outline" onClick={() => setSettingsOpen(true)}>
              Settings
            </Button>
          ) : null}
          <Button variant="outline" onClick={() => setWasting({ ingredientId: null, batch: null })}>
            Log waste
          </Button>
          <Button onClick={() => setReceiving({ ingredientId: null })}>Receive stock</Button>
        </div>
      }
    >
      <div className="flex flex-col gap-6">
        <SyncBanners onOpenSettings={() => setSettingsOpen(true)} />
        {choice.error ? <ErrorBanner error={choice.error} /> : null}
        {!choice.loading && choice.locations.length === 0 ? (
          <Banner variant="warning">
            <WarningRegular />
            <BannerTitle>No locations</BannerTitle>
            <BannerDescription>Stock is kept per location. Add a location in HitPay first.</BannerDescription>
          </Banner>
        ) : null}

        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <MetricCard loading={stock.isPending} icon={<PackageRegular />} iconColor="blue" title="Ingredients" content={String(rows.length)} />
          <MetricCard loading={stock.isPending} icon={<WarningRegular />} iconColor={low ? 'red' : 'grey'} title="Low or out of stock" content={String(low)} />
          <MetricCard
            loading={stock.isPending}
            icon={<Alarm1Regular />}
            iconColor={expiring ? 'red' : 'grey'}
            title="Expired or expiring"
            info
            tooltip={`Ingredients with stock that expired or expires within ${expiringDays} days.`}
            content={String(expiring)}
          />
          <MetricCard
            loading={syncStatus.isPending}
            icon={<Refresh1Regular />}
            iconColor="grey"
            title="Updated from HitPay"
            content={state.phase === 'syncing' ? 'Syncing…' : lastSynced ? timeAgo(lastSynced) : 'Not yet'}
            footer={
              <Button variant="link" size="sm" className="px-0" disabled={state.phase === 'syncing'} onClick={syncNow}>
                Sync now
              </Button>
            }
          />
        </div>

        {stock.isPending ? (
          <LoadingRows rows={5} />
        ) : stock.error ? (
          <ErrorBanner error={stock.error} onRetry={() => stock.refetch()} />
        ) : (
          <DataTable
            table={table}
            onRowClick={(row) => setDetail(row.row as StockRow)}
            cells={{
              statusLabel: (_, row) => <StockBadge status={(row.row as StockRow).status} />,
              expiry: (_, row) => {
                const item = row.row as StockRow
                return item.nextExpiry ? <ExpiryBadge day={item.nextExpiry} soonDays={expiringDays} /> : <span className="text-sm text-oc-muted-foreground">—</span>
              },
            }}
          />
        )}
      </div>

      <BatchesDialog
        row={detail}
        expiringDays={expiringDays}
        onClose={() => setDetail(null)}
        onReceive={(ingredientId) => {
          setDetail(null)
          setReceiving({ ingredientId })
        }}
        onWaste={(ingredientId, batch: Batch | null) => {
          setDetail(null)
          setWasting({ ingredientId, batch })
        }}
      />
      <ReceiveDialog open={receiving !== null} ingredientId={receiving?.ingredientId ?? null} onClose={() => setReceiving(null)} />
      <WasteDialog target={wasting} onClose={() => setWasting(null)} />
      {manager ? <SettingsDialog open={settingsOpen} onClose={() => setSettingsOpen(false)} /> : null}
    </PageLayout>
  )
}

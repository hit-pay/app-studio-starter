import { Link } from '@tanstack/react-router'
import { InformationRegular, WarningRegular } from '@mingcute/react/core-regular'

import { ErrorBanner, WaitingForAccess } from '@/components/stock/states'
import { useIsManager } from '@/lib/stock'
import { useSync, useSyncStatus } from '@/lib/sync'
import { Banner, BannerAction, BannerDescription, BannerTitle } from '@ui/banner'
import { Button, buttonVariants } from '@ui/button'

/** What the last sync with HitPay needs from people: access, a location for online orders, missing recipes. */
export function SyncBanners({ onOpenSettings }: { onOpenSettings: () => void }) {
  const manager = useIsManager()
  const { state, syncNow } = useSync()
  const status = useSyncStatus()

  if (state.phase === 'waiting') {
    return <WaitingForAccess integration="HitPay" purpose="Stock goes down by each product's recipe when an order is completed in HitPay." />
  }
  if (state.phase === 'error') return <ErrorBanner error={state.error} onRetry={syncNow} />

  const waiting = status.data?.waitingLocation ?? 0
  const unmatched = status.data?.unmatched ?? []
  return (
    <>
      {state.phase === 'done' && state.firstSync ? (
        <Banner>
          <InformationRegular />
          <BannerTitle>Connected to HitPay</BannerTitle>
          <BannerDescription>From now on, completed orders take their ingredients from stock. Orders before today are not counted.</BannerDescription>
        </Banner>
      ) : null}
      {waiting > 0 ? (
        <Banner variant="warning">
          <WarningRegular />
          <BannerTitle>
            {waiting} online {waiting === 1 ? 'order has' : 'orders have'} no location
          </BannerTitle>
          <BannerDescription>
            {manager ? 'Choose which location online orders take stock from, and they are counted on the next sync.' : 'A manager can choose which location online orders take stock from.'}
          </BannerDescription>
          {manager ? (
            <BannerAction>
              <Button variant="outline" size="sm" onClick={onOpenSettings}>
                Choose location
              </Button>
            </BannerAction>
          ) : null}
        </Banner>
      ) : null}
      {manager && unmatched.length > 0 ? (
        <Banner>
          <InformationRegular />
          <BannerTitle>
            {unmatched.length} {unmatched.length === 1 ? 'product sells' : 'products sell'} without a recipe
          </BannerTitle>
          <BannerDescription>
            {unmatched
              .slice(0, 3)
              .map((product) => product.name)
              .join(', ')}
            {unmatched.length > 3 ? ` and ${unmatched.length - 3} more` : ''} sold in the last 30 days without taking any ingredients.
          </BannerDescription>
          <BannerAction>
            <Link to="/recipes" className={buttonVariants({ variant: 'outline', size: 'sm' })}>
              Add recipes
            </Link>
          </BannerAction>
        </Banner>
      ) : null}
    </>
  )
}

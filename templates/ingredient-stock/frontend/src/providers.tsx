import type { ReactNode } from 'react'

import { LocationProvider } from '@/lib/location-choice'
import { SyncProvider } from '@/lib/sync'

/** Around every page: the location that the pages show, and following HitPay's orders. */
export function Providers({ children }: { children: ReactNode }) {
  return (
    <LocationProvider>
      <SyncProvider>{children}</SyncProvider>
    </LocationProvider>
  )
}

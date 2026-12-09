import { useQuery, useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'

import { call } from '@/lib/api'

// Stock follows HitPay orders without webhooks: every time the app opens it syncs, calling /api/sync page by page
// until HitPay has nothing new. Pages read the outcome from useSync().

type SyncState =
  | { phase: 'syncing' }
  | { phase: 'waiting' }
  | { phase: 'error'; error: Error }
  | { phase: 'done'; applied: number; waiting: number; reversed: number; firstSync: boolean }

type SyncContextValue = { state: SyncState; syncNow: () => void }

const SyncContext = createContext<SyncContextValue | null>(null)

/** A guard against an API that keeps saying there is more. */
const MAX_STEPS = 25

export function SyncProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient()
  const [state, setState] = useState<SyncState>({ phase: 'syncing' })
  const running = useRef(false)

  const syncNow = useCallback(() => {
    if (running.current) return
    running.current = true
    setState({ phase: 'syncing' })
    void (async () => {
      const total = { applied: 0, waiting: 0, reversed: 0, firstSync: false }
      try {
        let page = 1
        for (let step = 0; step < MAX_STEPS; step++) {
          const result = await call('POST', '/api/sync', { body: { page } })
          if (result.status === 'waiting') {
            setState({ phase: 'waiting' })
            return
          }
          total.applied += result.applied
          total.waiting += result.waiting
          total.reversed += result.reversed
          total.firstSync ||= result.firstSync
          if (!result.more) break
          page = result.nextPage ?? page + 1
        }
        setState({ phase: 'done', ...total })
      } catch (error) {
        setState({ phase: 'error', error: error instanceof Error ? error : new Error(String(error)) })
      } finally {
        running.current = false
        for (const key of ['stock', 'sync-status', 'movements', 'batches']) void queryClient.invalidateQueries({ queryKey: [key] })
      }
    })()
  }, [queryClient])

  // Once per opening of the app.
  useEffect(() => syncNow(), [syncNow])

  return <SyncContext.Provider value={{ state, syncNow }}>{children}</SyncContext.Provider>
}

export function useSync(): SyncContextValue {
  const value = useContext(SyncContext)
  if (!value) throw new Error('useSync must be used inside SyncProvider.')
  return value
}

/** When the app last synced, orders waiting for a location, and products sold that no recipe covers. */
export function useSyncStatus() {
  return useQuery({ queryKey: ['sync-status'], queryFn: () => call('GET', '/api/sync') })
}

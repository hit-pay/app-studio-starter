import { useQuery } from '@tanstack/react-query'

import { call } from '@/lib/api'

/** Everyone who can open this app. */
export function useStaff() {
  return useQuery({ queryKey: ['staff'], queryFn: () => call('GET', '/api/staff'), staleTime: 5 * 60_000 })
}

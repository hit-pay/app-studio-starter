import { useQuery } from '@tanstack/react-query'

import { call } from '@/lib/api'

/** Every role a staff member of the business can have. Use it for any list of roles. */
export function useRoles() {
  return useQuery({ queryKey: ['roles'], queryFn: () => call('GET', '/api/roles'), staleTime: 5 * 60_000 })
}

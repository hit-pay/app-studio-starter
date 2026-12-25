import { useQuery } from '@tanstack/react-query'
import { may } from 'backend/types'

import { call } from '@/lib/api'

/** Who is signed in. */
export function useCurrentUser() {
  return useQuery({ queryKey: ['me'], queryFn: () => call('GET', '/api/me'), staleTime: Infinity })
}

/** Whether the person may do this: a key of `permissions` in studio.json. The backend checks it too. */
export function useMay(permission: string): boolean {
  const { data } = useCurrentUser()

  return data ? may(data, permission) : false
}

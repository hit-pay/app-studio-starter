import type { Location } from 'backend/types'
import { createContext, useContext, useState, type ReactNode } from 'react'

import { useLocations } from '@/lib/locations'

// The location the pages show, shared so Stock, Count and History stay on the same outlet as staff move between
// them. It starts on the business's first location.

type LocationChoice = {
  locations: Location[]
  loading: boolean
  error: Error | null
  locationId: string | null
  setLocationId: (id: string | null) => void
  locationName: (id: string | null) => string
}

const LocationContext = createContext<LocationChoice | null>(null)

export function LocationProvider({ children }: { children: ReactNode }) {
  const query = useLocations()
  const [picked, setPicked] = useState<string | null>(null)
  const locations = query.data ?? []
  const locationId = picked && locations.some((location) => location.id === picked) ? picked : (locations[0]?.id ?? null)
  const locationName = (id: string | null) => locations.find((location) => location.id === id)?.name ?? 'Unnamed location'

  return (
    <LocationContext.Provider value={{ locations, loading: query.isPending, error: query.error, locationId, setLocationId: setPicked, locationName }}>
      {children}
    </LocationContext.Provider>
  )
}

export function useLocationChoice(): LocationChoice {
  const value = useContext(LocationContext)
  if (!value) throw new Error('useLocationChoice must be used inside LocationProvider.')
  return value
}

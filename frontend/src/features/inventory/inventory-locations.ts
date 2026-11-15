import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"

import type { DatabaseOption } from "@/components/database/database-model"
import { fetchInventoryLocations } from "@/lib/api"
import { locationLabel } from "@/lib/location-label"
import { keys } from "@/lib/query-keys"
import type { InventoryLocation } from "@/lib/types"

/** The in-transit holding place: stock passes through it, nobody picks it. */
const IN_TRANSIT_LOCATION_ID = "loc_transit"

/**
 * The shop's stock locations for the Inventory pages
 * (`GET /api/inventory/locations`), with what their registers and forms
 * read from them. Everything derived is built once per response, so
 * columns and filters built from `name` and `options` stay stable.
 */
export function useInventoryLocations(enabled: boolean) {
  const query = useQuery({
    queryKey: keys.inventoryLocations,
    queryFn: fetchInventoryLocations,
    enabled,
  })
  const derived = useMemo(() => {
    const all = query.data ?? []
    const byId = new Map(all.map((location) => [location.id, location]))
    /** Every place staff can choose: all but in transit. */
    const selectable: InventoryLocation[] = all.filter(
      (location) => location.id !== IN_TRANSIT_LOCATION_ID
    )
    const options: DatabaseOption[] = selectable.map((location) => ({
      value: location.id,
      label: locationLabel(location),
    }))
    const name = (id: string) => {
      const found = byId.get(id)
      return found ? locationLabel(found) : "Unknown location"
    }
    return {
      selectable,
      options,
      current: all.find((location) => location.is_current),
      name,
    }
  }, [query.data])
  return { query, ...derived }
}

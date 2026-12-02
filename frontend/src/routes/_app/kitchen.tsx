import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { KitchenScreen } from "@/features/kitchen/kitchen-screen"
import { KITCHEN_STATIONS, type KitchenStation } from "@/lib/types"

type KitchenSearch = { station?: KitchenStation }

/**
 * `/kitchen`: the kitchen screen for table service. `station` keeps one
 * station's tickets (Kitchen, Bar or Counter); without it, all show.
 */
export const Route = createFileRoute("/_app/kitchen")({
  validateSearch: (search: Record<string, unknown>): KitchenSearch => ({
    station: KITCHEN_STATIONS.find((value) => value === search.station),
  }),
  component: KitchenRoute,
})

function KitchenRoute() {
  const { station } = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <KitchenScreen
      station={station}
      onStationChange={(next) =>
        void navigate({ search: { station: next }, replace: true })
      }
    />
  )
}

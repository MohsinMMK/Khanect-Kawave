import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  MOVEMENT_VIEW_VALUES,
  type MovementView,
} from "@/features/inventory/stock-movement-model"
import { StockMovementsWorkspace } from "@/features/inventory/stock-movements-workspace"
import { optionalSearchChoice } from "@/lib/route-search"

type StockMovementsSearch = { view?: Exclude<MovementView, "all"> }

/** `/stock-movements`: stock history. `view` opens one kind of entry. */
export const Route = createFileRoute("/_app/stock-movements")({
  validateSearch: (search: Record<string, unknown>): StockMovementsSearch => ({
    view: optionalSearchChoice(search.view, MOVEMENT_VIEW_VALUES),
  }),
  component: StockMovementsRoute,
})

function StockMovementsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  return (
    <StockMovementsWorkspace
      view={search.view ?? "all"}
      onViewChange={(next) =>
        void navigate({
          search: { view: next === "all" ? undefined : next },
          replace: true,
        })
      }
    />
  )
}

import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  MOVEMENT_VIEW_VALUES,
  type StockMovementsSearch,
} from "@/features/inventory/inventory-search"
import { StockMovementsWorkspace } from "@/features/inventory/stock-movements-workspace"
import {
  optionalSearchChoice,
  optionalSearchText,
  useBatchedSearchPatch,
  withSavedView,
} from "@/lib/route-search"

/**
 * `/stock-movements`: stock history. `view` opens one kind of entry and `q`
 * searches the whole history; defaults stay out of the URL.
 */
export const Route = createFileRoute("/_app/stock-movements")({
  validateSearch: withSavedView(
    (search: Record<string, unknown>): StockMovementsSearch => ({
      view: optionalSearchChoice(search.view, MOVEMENT_VIEW_VALUES),
      q: optionalSearchText(search.q),
    })
  ),
  component: StockMovementsRoute,
})

function StockMovementsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<StockMovementsSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <StockMovementsWorkspace search={search} onSearchChange={writeSearch} />
  )
}

import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  sortValues,
  STOCKTAKE_SORT_KEYS,
  STOCKTAKE_VIEW_VALUES,
  type StocktakeSearch,
} from "@/features/inventory/inventory-search"
import { StocktakesWorkspace } from "@/features/inventory/stocktakes-workspace"
import {
  optionalSearchChoice,
  optionalSearchText,
  useBatchedSearchPatch,
  withSavedView,
} from "@/lib/route-search"

/**
 * `/stocktakes`: the stock counts register. `create` opens Start stock
 * count; `stocktake` opens that count's sheet. Defaults stay out of the URL.
 */
export const Route = createFileRoute("/_app/stocktakes")({
  validateSearch: withSavedView(
    (search: Record<string, unknown>): StocktakeSearch => ({
      create:
        search.create === true || search.create === "true" ? true : undefined,
      view: optionalSearchChoice(
        search.view,
        STOCKTAKE_VIEW_VALUES.filter((view) => view !== "all")
      ),
      q: optionalSearchText(search.q),
      location: optionalSearchText(search.location),
      status: optionalSearchText(search.status),
      sort: optionalSearchChoice(search.sort, sortValues(STOCKTAKE_SORT_KEYS)),
      stocktake: optionalSearchText(search.stocktake),
    })
  ),
  component: StocktakesRoute,
})

function StocktakesRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<StocktakeSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <StocktakesWorkspace
      createRequested={search.create}
      search={search}
      onSearchChange={writeSearch}
      onSearchPush={(patch) =>
        void navigate({ search: (previous) => ({ ...previous, ...patch }) })
      }
    />
  )
}

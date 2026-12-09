import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  ADJUSTMENT_SORT_KEYS,
  type AdjustmentSearch,
  sortValues,
} from "@/features/inventory/inventory-search"
import { AdjustmentsWorkspace } from "@/features/inventory/adjustments-workspace"
import {
  optionalSearchChoice,
  optionalSearchText,
  useBatchedSearchPatch,
  withSavedView,
} from "@/lib/route-search"

/**
 * `/adjustments`: the stock corrections register. `create` opens New stock
 * correction; `adjustment` opens that correction's sheet. Defaults stay out
 * of the URL.
 */
export const Route = createFileRoute("/_app/adjustments")({
  validateSearch: withSavedView(
    (search: Record<string, unknown>): AdjustmentSearch => ({
      create:
        search.create === true || search.create === "true" ? true : undefined,
      view: optionalSearchChoice(search.view, ["removed", "added"] as const),
      q: optionalSearchText(search.q),
      reason: optionalSearchText(search.reason),
      location: optionalSearchText(search.location),
      sort: optionalSearchChoice(search.sort, sortValues(ADJUSTMENT_SORT_KEYS)),
      adjustment: optionalSearchText(search.adjustment),
    })
  ),
  component: AdjustmentsRoute,
})

function AdjustmentsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<AdjustmentSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <AdjustmentsWorkspace
      createRequested={search.create}
      search={search}
      onSearchChange={writeSearch}
      onSearchPush={(patch) =>
        void navigate({ search: (previous) => ({ ...previous, ...patch }) })
      }
    />
  )
}

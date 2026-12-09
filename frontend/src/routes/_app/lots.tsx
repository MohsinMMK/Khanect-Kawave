import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  LOT_SORT_KEYS,
  LOT_STATUSES,
  LOT_VIEW_VALUES,
  type LotSearch,
  sortValues,
} from "@/features/inventory/inventory-search"
import { LotsWorkspace } from "@/features/inventory/lots-workspace"
import {
  optionalSearchChoice,
  optionalSearchPage,
  optionalSearchText,
  useBatchedSearchPatch,
  withSavedView,
} from "@/lib/route-search"

/**
 * `/lots`: Batches & expiry. `view` picks Expiring soon or Expired (All is
 * the default), `q`, `status` (All view) and `location` narrow the register,
 * `sort` orders it, `batch` opens a batch's sheet or full page (opening
 * the page adds a history entry, so the browser's Back returns to the
 * register). Defaults stay out of the URL.
 */
export const Route = createFileRoute("/_app/lots")({
  validateSearch: withSavedView(
    (search: Record<string, unknown>): LotSearch => ({
      view: optionalSearchChoice(
        search.view,
        LOT_VIEW_VALUES.filter((view) => view !== "all")
      ),
      q: optionalSearchText(search.q),
      status: optionalSearchChoice(search.status, LOT_STATUSES),
      location: optionalSearchText(search.location),
      sort: optionalSearchChoice(search.sort, sortValues(LOT_SORT_KEYS)),
      page: optionalSearchPage(search.page),
      batch: optionalSearchText(search.batch),
    })
  ),
  component: LotsRoute,
})

function LotsRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<LotSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <LotsWorkspace
      search={search}
      onSearchChange={writeSearch}
      onSearchPush={(patch) =>
        void navigate({ search: (previous) => ({ ...previous, ...patch }) })
      }
    />
  )
}

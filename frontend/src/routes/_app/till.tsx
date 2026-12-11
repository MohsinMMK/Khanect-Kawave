import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { TillPage } from "@/features/till/till-page"
import {
  validateTillSearch,
  type TillSearch,
} from "@/features/till/till-search"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"

/** `/till`: the day's sales, held sales, returns, expenses and Z reports. */
export const Route = createFileRoute("/_app/till")({
  validateSearch: withSavedView(validateTillSearch),
  component: TillRoute,
})

function TillRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<TillSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <TillPage
      search={search}
      onSearchChange={writeSearch}
      onSearchPush={(patch) =>
        void navigate({ search: (previous) => ({ ...previous, ...patch }) })
      }
    />
  )
}

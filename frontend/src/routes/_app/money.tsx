import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { MoneyPage } from "@/features/money/money-page"
import {
  validateMoneySearch,
  type MoneySearch,
} from "@/features/money/money-search"
import { prefetchMoney } from "@/lib/prefetch"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"

/**
 * `/money`: Cash & payments. `task` (and `party`) open a money task as
 * before; `view` picks the Payments or Expenses register, with its search,
 * filters, sort and the record shown in the sheet (or on its full page,
 * its own history entry, when the viewer chose Full page). Defaults stay
 * out of the URL.
 */
export const Route = createFileRoute("/_app/money")({
  loader: ({ context }) => prefetchMoney(context.queryClient),
  validateSearch: withSavedView(validateMoneySearch),
  component: MoneyRoute,
})

function MoneyRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<MoneySearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <MoneyPage
      search={search}
      onSearchChange={writeSearch}
      onSearchPush={(patch) =>
        void navigate({ search: (previous) => ({ ...previous, ...patch }) })
      }
    />
  )
}

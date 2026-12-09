import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  validateQuotesSearch,
  type QuotesSearch,
} from "@/features/quotes/quote-search"
import { QuotesPage } from "@/features/quotes/quotes-page"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"

/** `/quotes`: quotations, sales orders and held carts, all types by default. */
export const Route = createFileRoute("/_app/quotes/")({
  validateSearch: withSavedView(validateQuotesSearch),
  component: QuotesRoute,
})

function QuotesRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<QuotesSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return <QuotesPage search={search} onSearchChange={writeSearch} />
}

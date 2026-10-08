import { createFileRoute } from "@tanstack/react-router"

import { validateNewQuoteSearch } from "@/features/quotes/quote-search"
import { SalesPlanningWorkspace } from "@/features/quotes/quotes-workspace"
import { prefetchPosWorkspace } from "@/lib/prefetch"

/** `/quotes/new`: a new quotation (or `type` sales order / held cart). */
export const Route = createFileRoute("/_app/quotes/new")({
  loader: ({ context }) => prefetchPosWorkspace(context.queryClient),
  validateSearch: validateNewQuoteSearch,
  component: NewQuoteRoute,
})

function NewQuoteRoute() {
  const search = Route.useSearch()
  return (
    <SalesPlanningWorkspace
      start={{ mode: "new", kind: search.type ?? "quotation" }}
    />
  )
}

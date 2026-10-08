import { createFileRoute } from "@tanstack/react-router"

import { validateQuotesSearch } from "@/features/quotes/quote-search"
import { SalesPlanningWorkspace } from "@/features/quotes/quotes-workspace"
import { prefetchPosWorkspace } from "@/lib/prefetch"

/** `/quotes`: quotations, sales orders and held carts, all types by default. */
export const Route = createFileRoute("/_app/quotes/")({
  loader: ({ context }) => prefetchPosWorkspace(context.queryClient),
  validateSearch: validateQuotesSearch,
  component: QuotesRoute,
})

function QuotesRoute() {
  const search = Route.useSearch()
  return <SalesPlanningWorkspace start={{ mode: "list", filters: search }} />
}

import { createFileRoute } from "@tanstack/react-router"

import { QuoteEditorPage } from "@/features/quotes/quote-editor-page"
import { validateNewQuoteSearch } from "@/features/quotes/quote-search"
import { prefetchSell } from "@/lib/prefetch"

/** `/quotes/new`: a new quotation (or `type` sales order / held cart). */
export const Route = createFileRoute("/_app/quotes/new")({
  loader: ({ context }) => prefetchSell(context.queryClient),
  validateSearch: validateNewQuoteSearch,
  component: NewQuoteRoute,
})

function NewQuoteRoute() {
  const search = Route.useSearch()
  return (
    <QuoteEditorPage
      key={`${search.type ?? "quotation"}:${search.customer ?? ""}`}
      work={null}
      initialKind={search.type ?? "quotation"}
      initialCustomerId={search.customer ?? null}
    />
  )
}

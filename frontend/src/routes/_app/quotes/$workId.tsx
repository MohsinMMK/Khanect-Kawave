import { createFileRoute } from "@tanstack/react-router"

import { QuoteWorkPage } from "@/features/quotes/quote-work-page"
import { validateQuoteWorkSearch } from "@/features/quotes/quote-search"
import { prefetchSell } from "@/lib/prefetch"

/** `/quotes/$workId`: one saved quotation, sales order or held cart. */
export const Route = createFileRoute("/_app/quotes/$workId")({
  loader: ({ context }) => prefetchSell(context.queryClient),
  validateSearch: validateQuoteWorkSearch,
  component: QuoteRoute,
})

function QuoteRoute() {
  const { workId } = Route.useParams()
  const { done } = Route.useSearch()
  const navigate = Route.useNavigate()
  return (
    <QuoteWorkPage
      key={workId}
      workId={workId}
      done={done}
      onClearDone={() =>
        void navigate({
          to: "/quotes/$workId",
          params: { workId },
          search: {},
          replace: true,
        })
      }
    />
  )
}

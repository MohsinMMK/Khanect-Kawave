import { createFileRoute } from "@tanstack/react-router"

import { QuoteWorkPage } from "@/features/quotes/quote-work-page"
import { prefetchSell } from "@/lib/prefetch"

/** `/quotes/$workId`: one saved quotation, sales order or held cart. */
export const Route = createFileRoute("/_app/quotes/$workId")({
  loader: ({ context }) => prefetchSell(context.queryClient),
  component: QuoteRoute,
})

function QuoteRoute() {
  const { workId } = Route.useParams()
  return <QuoteWorkPage key={workId} workId={workId} />
}

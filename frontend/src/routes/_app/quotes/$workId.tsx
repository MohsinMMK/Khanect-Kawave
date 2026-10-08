import { createFileRoute } from "@tanstack/react-router"

import { SalesPlanningWorkspace } from "@/features/quotes/quotes-workspace"
import { prefetchPosWorkspace } from "@/lib/prefetch"

/** `/quotes/$workId`: one saved quotation, sales order or held cart. */
export const Route = createFileRoute("/_app/quotes/$workId")({
  loader: ({ context }) => prefetchPosWorkspace(context.queryClient),
  component: QuoteRoute,
})

function QuoteRoute() {
  const { workId } = Route.useParams()
  return (
    <SalesPlanningWorkspace key={workId} start={{ mode: "work", id: workId }} />
  )
}

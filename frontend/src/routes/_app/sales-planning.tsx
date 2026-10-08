import { createFileRoute } from "@tanstack/react-router"

import { SalesPlanningWorkspace } from "@/features/quotes/quotes-workspace"
import { prefetchPosWorkspace } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/sales-planning")({
  loader: ({ context }) => prefetchPosWorkspace(context.queryClient),
  component: SalesPlanningWorkspace,
})

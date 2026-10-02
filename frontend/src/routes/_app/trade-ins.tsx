import { createFileRoute } from "@tanstack/react-router"

import { TradeInWorkspace } from "@/features/trade-in/trade-in-workspace"
import { prefetchPosWorkspace } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/trade-ins")({
  loader: ({ context }) => prefetchPosWorkspace(context.queryClient),
  validateSearch: (search: Record<string, unknown>): { create?: boolean } => ({
    create:
      search.create === true || search.create === "true" ? true : undefined,
  }),
  component: TradeInRoute,
})

function TradeInRoute() {
  const { create } = Route.useSearch()
  return <TradeInWorkspace createRequested={create} />
}

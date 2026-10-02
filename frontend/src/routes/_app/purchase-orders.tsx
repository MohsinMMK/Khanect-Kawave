import { createFileRoute } from "@tanstack/react-router"

import { PurchaseOrdersWorkspace } from "@/features/purchases/purchase-orders-workspace"
import { prefetchPosWorkspace } from "@/lib/prefetch"

export const Route = createFileRoute("/_app/purchase-orders")({
  loader: ({ context }) => prefetchPosWorkspace(context.queryClient),
  validateSearch: (search: Record<string, unknown>): { create?: boolean } => ({
    create:
      search.create === true || search.create === "true" ? true : undefined,
  }),
  component: PurchaseOrdersRoute,
})

function PurchaseOrdersRoute() {
  const { create } = Route.useSearch()
  return <PurchaseOrdersWorkspace createRequested={create} />
}

import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  validatePurchaseOrdersSearch,
  type PurchaseOrdersSearch,
} from "@/features/purchases/purchase-order-search"
import { PurchaseOrdersWorkspace } from "@/features/purchases/purchase-orders-workspace"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"
import { prefetchPosWorkspace } from "@/lib/prefetch"

/**
 * `/purchase-orders`: the order register. Search, status and sort stay in
 * the URL without their defaults; `order` opens that order's sheet or full page and
 * `create` opens a new order.
 */
export const Route = createFileRoute("/_app/purchase-orders")({
  loader: ({ context }) => prefetchPosWorkspace(context.queryClient),
  validateSearch: withSavedView(validatePurchaseOrdersSearch),
  component: PurchaseOrdersRoute,
})

function PurchaseOrdersRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<PurchaseOrdersSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return (
    <PurchaseOrdersWorkspace
      search={search}
      onSearchChange={writeSearch}
      onSearchPush={(patch) =>
        void navigate({ search: (previous) => ({ ...previous, ...patch }) })
      }
    />
  )
}

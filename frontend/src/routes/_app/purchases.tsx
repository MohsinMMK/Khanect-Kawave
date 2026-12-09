import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  validatePurchasesSearch,
  type PurchasesSearch,
} from "@/features/purchases/purchase-bill-search"
import { PurchasesWorkspace } from "@/features/purchases/purchases-workspace"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"
import { prefetchDocumentRegisters } from "@/lib/prefetch"

/**
 * `/purchases`: the purchase register. Search, view, filters and sort stay
 * in the URL without their defaults; `bill` opens that purchase or return
 * in its sheet and `create` opens a new purchase.
 */
export const Route = createFileRoute("/_app/purchases")({
  loader: ({ context }) => prefetchDocumentRegisters(context.queryClient),
  validateSearch: withSavedView(validatePurchasesSearch),
  component: PurchasesRoute,
})

function PurchasesRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<PurchasesSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return <PurchasesWorkspace search={search} onSearchChange={writeSearch} />
}

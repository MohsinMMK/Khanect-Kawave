import { createFileRoute } from "@tanstack/react-router"

import { SupplierPage } from "@/features/parties/supplier-page"
import { prefetchParty } from "@/lib/prefetch"

/**
 * `/suppliers/<id>`: the supplier's full page, opened from the record
 * sheet's Full page layout. A failed prefetch leaves the page to show its
 * own retry.
 */
export const Route = createFileRoute("/_app/suppliers/$supplierId")({
  loader: ({ context, params }) =>
    prefetchParty(context.queryClient, params.supplierId).catch(
      () => undefined
    ),
  component: SupplierRoute,
})

function SupplierRoute() {
  const { supplierId } = Route.useParams()
  return <SupplierPage key={supplierId} partyId={supplierId} />
}

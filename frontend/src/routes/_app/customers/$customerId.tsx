import { createFileRoute } from "@tanstack/react-router"

import { CustomerPage } from "@/features/parties/customer-page"
import { prefetchParty } from "@/lib/prefetch"

/**
 * `/customers/<id>`: the customer's full page, opened from the record
 * sheet's Full page layout. A failed prefetch leaves the page to show its
 * own retry.
 */
export const Route = createFileRoute("/_app/customers/$customerId")({
  loader: ({ context, params }) =>
    prefetchParty(context.queryClient, params.customerId).catch(
      () => undefined
    ),
  component: CustomerRoute,
})

function CustomerRoute() {
  const { customerId } = Route.useParams()
  return <CustomerPage key={customerId} partyId={customerId} />
}

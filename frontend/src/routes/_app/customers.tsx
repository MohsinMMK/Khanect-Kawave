import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { CustomersPage } from "@/features/parties/customers-page"
import {
  validateCustomersSearch,
  type CustomersSearch,
} from "@/features/parties/customer-register-search"
import { prefetchParties } from "@/lib/prefetch"
import { useBatchedSearchPatch } from "@/lib/route-search"

/**
 * `/customers`: the customer register. Defaults stay out of the URL;
 * `customer` opens that customer's side sheet.
 */
export const Route = createFileRoute("/_app/customers")({
  loader: ({ context }) => prefetchParties(context.queryClient),
  validateSearch: validateCustomersSearch,
  component: CustomersRoute,
})

function CustomersRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<CustomersSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return <CustomersPage search={search} onSearchChange={writeSearch} />
}

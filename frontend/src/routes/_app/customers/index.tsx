import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { CustomersPage } from "@/features/parties/customers-page"
import {
  validateCustomersSearch,
  type CustomersSearch,
} from "@/features/parties/customer-register-search"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"

/**
 * `/customers`: the customer register. Defaults stay out of the URL;
 * `customer` opens that customer's side sheet. The register pages its own
 * rows from the server, so the route prefetches no contact list.
 */
export const Route = createFileRoute("/_app/customers/")({
  validateSearch: withSavedView(validateCustomersSearch),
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

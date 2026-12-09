import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { SuppliersPage } from "@/features/parties/supplier-register"
import {
  validateSuppliersSearch,
  type SuppliersSearch,
} from "@/features/parties/supplier-search"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"

/**
 * `/suppliers`: the supplier register. Defaults stay out of the URL;
 * `supplier` opens that supplier's side sheet. The register pages its own
 * rows from the server, so the route prefetches no contact list.
 */
export const Route = createFileRoute("/_app/suppliers/")({
  validateSearch: withSavedView(validateSuppliersSearch),
  component: SuppliersRoute,
})

function SuppliersRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<SuppliersSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return <SuppliersPage search={search} onSearchChange={writeSearch} />
}

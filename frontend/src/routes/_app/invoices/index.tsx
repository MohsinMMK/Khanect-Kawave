import { createFileRoute, useNavigate } from "@tanstack/react-router"

import { InvoicesPage } from "@/features/invoices/invoices-page"
import {
  validateInvoicesSearch,
  type InvoicesSearch,
} from "@/features/invoices/invoice-search"
import { prefetchDocumentRegisters } from "@/lib/prefetch"
import { useBatchedSearchPatch, withSavedView } from "@/lib/route-search"

/**
 * `/invoices`: the sales invoice, draft and return register. Defaults stay
 * out of the URL; `returnFor` opens the guided return for that invoice.
 */
export const Route = createFileRoute("/_app/invoices/")({
  loader: ({ context }) => prefetchDocumentRegisters(context.queryClient),
  validateSearch: withSavedView(validateInvoicesSearch),
  component: InvoicesRoute,
})

function InvoicesRoute() {
  const search = Route.useSearch()
  const navigate = useNavigate({ from: Route.fullPath })
  const writeSearch = useBatchedSearchPatch<InvoicesSearch>(
    (patch) =>
      void navigate({
        search: (previous) => ({ ...previous, ...patch }),
        replace: true,
      })
  )
  return <InvoicesPage search={search} onSearchChange={writeSearch} />
}

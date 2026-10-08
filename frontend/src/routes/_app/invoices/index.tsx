import { createFileRoute, useNavigate } from "@tanstack/react-router"

import {
  SalesWorkspace,
  type InvoicesSearch,
} from "@/features/sales/sales-workspace"
import { prefetchDocumentRegisters } from "@/lib/prefetch"
import { optionalSearchText, useBatchedSearchPatch } from "@/lib/route-search"

/**
 * `/invoices`: the sales invoice and return register. Defaults stay out of
 * the URL; `returnFor` opens the guided return for that original invoice.
 */
export const Route = createFileRoute("/_app/invoices/")({
  loader: ({ context }) => prefetchDocumentRegisters(context.queryClient),
  validateSearch: (search: Record<string, unknown>): InvoicesSearch => ({
    tab:
      search.tab === "returns" || search.tab === "drafts"
        ? search.tab
        : undefined,
    q: optionalSearchText(search.q),
    date: search.date === "today" ? "today" : undefined,
    returnFor: optionalSearchText(search.returnFor),
  }),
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
  return <SalesWorkspace search={search} onSearchChange={writeSearch} />
}

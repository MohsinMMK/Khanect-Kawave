import { createFileRoute } from "@tanstack/react-router"

import { NewInvoicePage } from "@/features/invoices/new-invoice-page"
import { validateNewInvoiceSearch } from "@/features/invoices/invoice-search"
import { prefetchSell } from "@/lib/prefetch"

/** `/invoices/new`: the full-page invoice editor (`customer` preselects, `item` starts the first line, `memo` fills the internal note). */
export const Route = createFileRoute("/_app/invoices/new")({
  loader: ({ context }) => prefetchSell(context.queryClient),
  validateSearch: validateNewInvoiceSearch,
  component: NewInvoiceRoute,
})

function NewInvoiceRoute() {
  const search = Route.useSearch()
  return (
    <NewInvoicePage
      customer={search.customer ?? null}
      item={search.item ?? null}
      memo={search.memo ?? null}
    />
  )
}

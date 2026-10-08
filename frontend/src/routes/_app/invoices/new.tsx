import { createFileRoute } from "@tanstack/react-router"

import { InvoiceEditorPage } from "@/features/invoices/invoice-editor-page"
import { emptyInvoiceEditorState } from "@/features/invoices/invoice-editor-model"
import { validateNewInvoiceSearch } from "@/features/invoices/invoice-search"
import { prefetchSell } from "@/lib/prefetch"

/** `/invoices/new`: the full-page invoice editor (`customer` preselects). */
export const Route = createFileRoute("/_app/invoices/new")({
  loader: ({ context }) => prefetchSell(context.queryClient),
  validateSearch: validateNewInvoiceSearch,
  component: NewInvoiceRoute,
})

function NewInvoiceRoute() {
  const search = Route.useSearch()
  return (
    <InvoiceEditorPage
      key={search.customer ?? ""}
      draft={null}
      initialState={emptyInvoiceEditorState(search.customer ?? null)}
    />
  )
}

import { createFileRoute } from "@tanstack/react-router"

import { InvoiceDraftPage } from "@/features/invoices/invoice-draft-page"
import { prefetchSell } from "@/lib/prefetch"

/** `/invoices/drafts/$draftId`: one saved invoice draft in the editor. */
export const Route = createFileRoute("/_app/invoices/drafts/$draftId")({
  loader: ({ context }) => prefetchSell(context.queryClient),
  component: InvoiceDraftRoute,
})

function InvoiceDraftRoute() {
  const { draftId } = Route.useParams()
  return <InvoiceDraftPage key={draftId} draftId={draftId} />
}

import { createFileRoute } from "@tanstack/react-router"
import { PublicInvoicePage } from "@/features/invoices/public-invoice-page"

/** Customer invoice link `/i/{business}/{invoice}#token=…` (no staff shell). */
export const Route = createFileRoute("/i/$businessId/$invoiceId")({
  component: InvoiceLinkPage,
})
function InvoiceLinkPage() {
  const { businessId, invoiceId } = Route.useParams()
  return (
    <PublicInvoicePage
      key={`${businessId}:${invoiceId}`}
      businessId={businessId}
      invoiceId={invoiceId}
    />
  )
}

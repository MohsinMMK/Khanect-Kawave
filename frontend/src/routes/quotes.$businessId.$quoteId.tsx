import { createFileRoute } from "@tanstack/react-router"
import { CustomerQuotePage } from "@/features/sales/customer-quote-page"
export const Route = createFileRoute("/quotes/$businessId/$quoteId")({
  component: QuotePage,
})
function QuotePage() {
  const { businessId, quoteId } = Route.useParams()
  return (
    <CustomerQuotePage
      key={`${businessId}:${quoteId}`}
      businessId={businessId}
      quoteId={quoteId}
    />
  )
}

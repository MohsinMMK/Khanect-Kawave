import { useQuery } from "@tanstack/react-query"
import { useNavigate, useParams } from "@tanstack/react-router"

import { useRecordRecent } from "@/components/nav-memory"
import { ErrorAlert, QueryGate } from "@/components/query-state"
import { MissingPinOffer } from "@/components/missing-pin-offer"
import { isNotFound } from "@/lib/http"
import { RecordPage } from "@/components/record-page"
import { useRecordPageBack } from "@/components/record-page-model"
import { fetchDocument } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { InvoicePage } from "@/features/invoices/invoice-page"
import { PurchasePage } from "@/features/purchases/purchase-page"
import { DocumentRecordPage } from "./document-record-page"

/** Purchases and supplier returns open on their own record page. */
const PURCHASE_TYPES = [
  "supplier_purchase",
  "customer_purchase",
  "purchase_return",
]

/**
 * A saved record's full page (`/documents/<id>`): an invoice, a purchase or
 * any other record (a return, a payment) on its own `RecordPage`. While the
 * record loads, or when it cannot, the page frame shows with Back.
 */
export function DocumentPage() {
  const { documentId } = useParams({ from: "/_app/documents/$documentId" })
  const navigate = useNavigate()
  const document = useQuery({
    queryKey: keys.document(documentId),
    queryFn: () => fetchDocument(documentId),
  })
  const goBack = useRecordPageBack(() => {
    void navigate({ to: "/" })
  })
  const doc = document.data
  const isSale = doc?.doc_type === "sale"
  const customerName = doc?.render_document?.customer?.name
  // An opened invoice joins the sidebar's Recent list once it has loaded.
  useRecordRecent(
    doc && isSale
      ? {
          href: `/documents/${doc.id}`,
          label: customerName
            ? `${doc.doc_number} · ${customerName}`
            : doc.doc_number,
          kind: "invoice",
        }
      : null
  )

  if (!doc)
    return (
      <RecordPage label="Document" onBack={goBack}>
        <div className="px-4 py-6 sm:px-6">
          {isNotFound(document.error) ? (
            // A record the shop does not have cannot appear by trying again.
            <>
              <ErrorAlert
                error={document.error}
                title="Record not found"
                recovery="This record could not be found. It may have been deleted, or the link may be wrong."
              />
              <MissingPinOffer href={`/documents/${documentId}`} />
            </>
          ) : (
            <QueryGate
              isPending={document.isPending}
              error={document.error}
              onRetry={() => void document.refetch()}
              isRetrying={document.isFetching}
              recovery="This record could not be loaded. Check the connection and try again."
            >
              {null}
            </QueryGate>
          )}
        </div>
      </RecordPage>
    )
  if (isSale) return <InvoicePage key={doc.id} document={doc} />
  if (PURCHASE_TYPES.includes(doc.doc_type))
    return <PurchasePage key={doc.id} document={doc} />
  return <DocumentRecordPage key={doc.id} document={doc} />
}

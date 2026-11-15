import { QueryGate } from "@/components/query-state"
import type { DocumentSummary, SalesWorkSummary } from "@/lib/types"

import { useCustomerDocumentEntries } from "./customer-document-entries"
import { customerDocumentsEmpty, customerRow } from "./party-document-rows"
import { PartyDocumentsTable } from "./party-row-details"

/**
 * A customer's invoices and returns with their quotes and sales orders,
 * newest first, each marked with what it is (`useCustomerDocumentEntries`),
 * in the shared documents table. Invoices and quotes open over the sheet;
 * a return opens its own page.
 */
export function CustomerDocuments({
  partyId,
  onOpenInvoice,
  onOpenQuote,
}: {
  partyId: string
  onOpenInvoice: (row: DocumentSummary) => void
  onOpenQuote: (row: SalesWorkSummary) => void
}) {
  const {
    entries,
    pending,
    failed,
    moreFailed,
    hasMore,
    loadingMore,
    loadMore,
  } = useCustomerDocumentEntries(partyId)
  return (
    <section aria-label="Documents" className="flex min-w-0 flex-col gap-3">
      <QueryGate
        isPending={pending}
        error={failed?.error ?? null}
        onRetry={() => void failed?.refetch()}
        isRetrying={failed?.isFetching ?? false}
        recovery="Documents could not be loaded. Check the connection and try again."
      >
        <PartyDocumentsTable
          label="Documents"
          storageKey="kawave.customers.peek-documents.views.v1"
          rows={entries.map(customerRow)}
          empty={customerDocumentsEmpty({ hasMore, moreFailed })}
          more={
            hasMore
              ? { loading: loadingMore, failed: moreFailed, onLoad: loadMore }
              : null
          }
          openInPlace={(row) => {
            if (row.source.kind === "quote") {
              onOpenQuote(row.source.row)
              return true
            }
            if (row.source.row.doc_type === "sale") {
              onOpenInvoice(row.source.row)
              return true
            }
            return false
          }}
        />
      </QueryGate>
    </section>
  )
}

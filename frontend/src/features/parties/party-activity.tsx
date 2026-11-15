import { QueryGate } from "@/components/query-state"
import { SectionTitle } from "@/components/workspace-heading"
import type { DocumentSummary } from "@/lib/types"

import { usePartyActivityRows } from "./party-document-rows"
import { PartyDocumentsTable } from "./party-row-details"

/** Sales and sale returns open in the invoice panel; others open their page. */
const PANEL_DOCUMENTS = new Set(["sale", "sale_return"])

/**
 * A party's transaction history in the shared documents table, newest
 * first, with older pages added below (`usePartyActivityRows`).
 */
export function PartyActivity({
  partyId,
  headingLevel = 3,
  onOpenDocument,
}: {
  partyId: string
  headingLevel?: 2 | 3
  /**
   * Opens a sale or sale return over the current screen instead of leaving
   * it; other documents still open their own page.
   */
  onOpenDocument?: (document: DocumentSummary) => void
}) {
  const activity = usePartyActivityRows(partyId)
  return (
    <section
      aria-label="Transaction history"
      className="flex min-w-0 flex-col gap-3"
    >
      <div>
        <SectionTitle level={headingLevel}>Transaction history</SectionTitle>
      </div>
      <QueryGate
        isPending={activity.pending}
        error={activity.failed?.error ?? null}
        onRetry={() => void activity.failed?.refetch()}
        isRetrying={activity.failed?.isFetching ?? false}
        recovery="Transaction history could not be loaded. Try again to see linked documents."
      >
        <PartyDocumentsTable
          label="Transaction history"
          storageKey="kawave.parties.activity.views.v1"
          rows={activity.rows}
          empty="No transactions yet."
          more={activity.more}
          openInPlace={(row) => {
            if (
              !onOpenDocument ||
              row.source.kind !== "document" ||
              !PANEL_DOCUMENTS.has(row.source.row.doc_type)
            ) {
              return false
            }
            onOpenDocument(row.source.row)
            return true
          }}
        />
      </QueryGate>
    </section>
  )
}

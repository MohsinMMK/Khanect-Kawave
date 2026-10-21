import { RecordPanel } from "@/components/ui/record-panel"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"

import { PaymentStatusBadge } from "@/components/document-status-badges"
import { MoneyText } from "@/components/money-text"
import { QueryGate } from "@/components/query-state"
import { SectionTitle } from "@/components/workspace-heading"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader } from "@/components/ui/empty"
import { Item } from "@/components/ui/item"
import { fetchPartyActivity } from "@/lib/api"
import type { DocumentSummary } from "@/lib/types"
import { formatPostedOn } from "@/lib/posted-on"
import { keys } from "@/lib/query-keys"
import { staffLabel } from "@/lib/staff-labels"

const PAGE_SIZE = 20
const GOODS_DOCUMENTS = new Set([
  "sale",
  "sale_return",
  "supplier_purchase",
  "customer_purchase",
  "purchase_return",
])

export type PartyActivityDocument = DocumentSummary

/** Sales and sale returns open in the invoice panel; others open their page. */
const PANEL_DOCUMENTS = new Set(["sale", "sale_return"])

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
  onOpenDocument?: (document: PartyActivityDocument) => void
}) {
  const [offset, setOffset] = useState(0)
  const activity = useQuery({
    queryKey: keys.partyActivity(partyId, offset),
    queryFn: () => fetchPartyActivity(partyId, offset),
  })

  return (
    <section
      aria-label="Transaction history"
      className="flex min-w-0 flex-col gap-3"
    >
      <div>
        <SectionTitle level={headingLevel}>Transaction history</SectionTitle>
      </div>
      <QueryGate
        isPending={activity.isPending}
        error={activity.error}
        onRetry={() => void activity.refetch()}
        isRetrying={activity.isFetching}
        recovery="Transaction history could not be loaded. Try again to see linked documents."
      >
        {activity.data?.rows.length ? (
          <RecordPanel render={<ul />} divided>
            {activity.data.rows.map((document) => (
              <li key={document.id}>
                {onOpenDocument && PANEL_DOCUMENTS.has(document.doc_type) ? (
                  <Item
                    render={<button type="button" />}
                    variant="list-row"
                    size="row"
                    interactive="button"
                    className="justify-between"
                    onClick={() => onOpenDocument(document)}
                  >
                    <ActivityRowContent document={document} />
                  </Item>
                ) : (
                  <Item
                    render={
                      <Link
                        to="/documents/$documentId"
                        params={{ documentId: document.id }}
                      />
                    }
                    variant="list-row"
                    size="row"
                    interactive="button"
                    className="justify-between"
                  >
                    <ActivityRowContent document={document} />
                  </Item>
                )}
              </li>
            ))}
          </RecordPanel>
        ) : (
          <Empty variant="compact">
            <EmptyHeader>
              <EmptyDescription>
                {offset === 0
                  ? "No transactions yet."
                  : "No older transactions on this page."}
              </EmptyDescription>
            </EmptyHeader>
          </Empty>
        )}
        {offset > 0 || activity.data?.has_more ? (
          <div className="mt-4 flex items-center justify-between gap-3">
            <Button
              type="button"
              variant="outline"
              disabled={offset === 0 || activity.isFetching}
              onClick={() =>
                setOffset((current) => Math.max(0, current - PAGE_SIZE))
              }
            >
              Newer
            </Button>
            <span className="text-xs text-muted-foreground">
              Page {Math.floor(offset / PAGE_SIZE) + 1}
            </span>
            <Button
              type="button"
              variant="outline"
              disabled={!activity.data?.has_more || activity.isFetching}
              onClick={() => setOffset((current) => current + PAGE_SIZE)}
            >
              Older
            </Button>
          </div>
        ) : null}
      </QueryGate>
    </section>
  )
}

function ActivityRowContent({ document }: { document: PartyActivityDocument }) {
  return (
    <>
      <span className="min-w-0">
        <span className="block font-medium">
          <bdi>{document.doc_number}</bdi>
        </span>
        <span className="mt-0.5 block text-xs text-foreground/65">
          {staffLabel(document.doc_type)} · {formatPostedOn(document.posted_at)}
          {document.status === "reversed" || document.reversed
            ? " · Cancelled"
            : ""}
        </span>
      </span>
      {GOODS_DOCUMENTS.has(document.doc_type) ? (
        <span className="flex shrink-0 items-center gap-2">
          {document.doc_type === "sale" && document.payment_state ? (
            <PaymentStatusBadge state={document.payment_state} />
          ) : null}
          <span className="font-medium tabular-nums">
            <MoneyText value={document.total} />
          </span>
        </span>
      ) : null}
    </>
  )
}

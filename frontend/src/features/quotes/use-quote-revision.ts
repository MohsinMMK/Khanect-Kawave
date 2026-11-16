import { useQuery } from "@tanstack/react-query"

import { documentDeliveryOn } from "@/features/documents/document-delivery-on"
import { ApiRequestError } from "@/lib/http"
import { fetchQuoteRevision, type QuoteRevision } from "@/lib/quote-approval"
import { businessQueryKey } from "@/lib/session-runtime"
import type { AuthUser, SalesWorkItem } from "@/lib/types"
import type { QuoteCapabilities, RevisionRead } from "./quote-lifecycle"

export function quoteRevisionKey(workId: string) {
  return businessQueryKey(["quote-revision", workId])
}

/** Staff quote capabilities from the signed-in user. */
export function quoteCapabilities(
  user: AuthUser | null | undefined,
  books: boolean
): QuoteCapabilities {
  const capabilities = user?.capabilities ?? []
  return {
    books,
    readRevision: capabilities.includes("sales_document_read"),
    issueRevision: capabilities.includes("sales_document_issue"),
    send: capabilities.includes("delivery_request"),
    deliveryOff: !documentDeliveryOn(user),
    exportPdf: capabilities.includes("document_export"),
  }
}

/**
 * The current frozen revision of a saved quotation, or of the sales order an
 * accepted quotation became. A 404 means there is none (legacy, or an order
 * entered directly); other failures leave the path unknown so staff reload
 * before acting.
 */
export function useQuoteRevision(
  work: Pick<SalesWorkItem, "id" | "kind" | "status">,
  canRead: boolean
) {
  const enabled =
    canRead && work.kind !== "held_cart" && work.status !== "draft"
  const query = useQuery({
    queryKey: quoteRevisionKey(work.id),
    queryFn: ({ signal }) => fetchQuoteRevision(work.id, signal),
    enabled,
    retry: false,
  })
  const quote: QuoteRevision | undefined = enabled ? query.data : undefined
  const read: RevisionRead = !enabled
    ? { status: "skipped" }
    : quote
      ? { status: "loaded", state: quote.state, expiresAt: quote.expires_at }
      : query.isError
        ? query.error instanceof ApiRequestError && query.error.status === 404
          ? { status: "missing" }
          : { status: "error" }
        : { status: "pending" }
  return { query, quote, read }
}

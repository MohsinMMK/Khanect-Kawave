import { useQuery } from "@tanstack/react-query"

import { apiRequest, isNotFound } from "@/lib/http"
import { businessQueryKey } from "@/lib/session-runtime"

/** One sent version of a quote, newest first, as the Versions list shows it. */
export type QuoteVersionSummary = {
  revision_number: number
  total: string
  issued_at: string
  line_count: number
  /** "3 items · Tablet, Stand…", as the server words it. */
  line_summary?: string | null
  state: "pending" | "accepted" | "superseded" | "cancelled" | "declined"
  view_count?: number | null
}

/** Under the work item's key, so its refreshes also refresh the activity. */
export function quoteActivityQueryKey(workId: string) {
  return businessQueryKey(["sales-work", workId, "activity"] as const)
}

export function quoteVersionsQueryKey(workId: string) {
  return businessQueryKey(["sales-work", workId, "quote-revisions"] as const)
}

/**
 * Every sent version of a quote. Resolves to null when this server does not
 * list versions yet (404), so the page hides the list rather than failing.
 */
export async function fetchQuoteVersions(
  workId: string,
  signal?: AbortSignal
): Promise<QuoteVersionSummary[] | null> {
  try {
    return await apiRequest<QuoteVersionSummary[]>(
      "GET",
      `/api/sales-work/${encodeURIComponent(workId)}/quote-revisions`,
      { signal }
    )
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

export function useQuoteVersions(workId: string, enabled: boolean) {
  return useQuery({
    queryKey: quoteVersionsQueryKey(workId),
    queryFn: ({ signal }) => fetchQuoteVersions(workId, signal),
    enabled,
    retry: false,
  })
}

/**
 * Ends a sent, undecided quote's offer now: the customer link stops
 * accepting. Idempotent on the server.
 */
export function markQuoteExpired(workId: string) {
  return apiRequest<unknown>(
    "POST",
    `/api/sales-work/${encodeURIComponent(workId)}/mark-expired`
  )
}

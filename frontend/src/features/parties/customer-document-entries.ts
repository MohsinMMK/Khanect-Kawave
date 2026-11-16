import { useEffect } from "react"
import { useInfiniteQuery } from "@tanstack/react-query"

import { fetchPartyActivity, fetchSalesWorkPage } from "@/lib/api"
import { shopDay } from "@/lib/shop-time"
import { keys } from "@/lib/query-keys"
import type { DocumentSummary, SalesWorkSummary } from "@/lib/types"

const PAGE_SIZE = 20

/** Rows in order, each record once (pages can overlap after a new save). */
function uniqueRows<R extends { id: string }>(rows: readonly R[]): R[] {
  return [...new Map(rows.map((row) => [row.id, row])).values()]
}

/** Customer-facing invoice documents; payments live on Balance and Account. */
const INVOICE_TYPES = new Set(["sale", "sale_return"])

export type CustomerDocumentEntry =
  | {
      source: "invoice"
      id: string
      day: string
      at: string
      row: DocumentSummary
    }
  | {
      source: "quote"
      id: string
      day: string
      at: string
      row: SalesWorkSummary
    }

/*
 * Each entry's `day` is its business date in the shop's time zone, so the
 * two lists sort and cut off on the same calendar: an invoice's
 * transaction date (else its posting day in the shop), a quote's creation
 * day in the shop.
 */
export function invoiceEntry(row: DocumentSummary): CustomerDocumentEntry {
  const at = row.posted_at ?? ""
  return {
    source: "invoice",
    id: row.id,
    day: row.transaction_date ?? shopDay(at) ?? at.slice(0, 10),
    at,
    row,
  }
}

export function quoteEntry(row: SalesWorkSummary): CustomerDocumentEntry {
  return {
    source: "quote",
    id: row.id,
    day: shopDay(row.created_at) ?? row.created_at.slice(0, 10),
    at: row.created_at,
    row,
  }
}

function newestFirst(a: CustomerDocumentEntry, b: CustomerDocumentEntry) {
  if (a.day !== b.day) return a.day < b.day ? 1 : -1
  return a.at < b.at ? 1 : a.at > b.at ? -1 : 0
}

/** A customer's documents as both lists have loaded them, newest first. */
export type CustomerDocumentEntries = {
  entries: CustomerDocumentEntry[]
  pending: boolean
  /**
   * A list whose first page failed, to show and retry in place of the
   * rows (the merged order cannot be trusted without it).
   */
  failed:
    | { error: Error | null; refetch: () => unknown; isFetching: boolean }
    | undefined
  /** An older page failed: the loaded rows stay, with a retry under them. */
  moreFailed: boolean
  hasMore: boolean
  loadingMore: boolean
  /** Loads the next pages; after `moreFailed`, tries them again. */
  loadMore: () => void
}

/**
 * A customer's invoices and returns with their quotes and sales orders,
 * newest first. Both lists load a page at a time; while one still has
 * older pages, only rows at least as new as its oldest loaded row show, so
 * the merged order never skips a document. The peek's Documents and the
 * register row's unfolded documents share these queries.
 */
export function useCustomerDocumentEntries(
  partyId: string
): CustomerDocumentEntries {
  const invoices = useInfiniteQuery({
    queryKey: keys.partyDocumentPages(partyId),
    queryFn: ({ pageParam }) => fetchPartyActivity(partyId, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.has_more ? pages.length * PAGE_SIZE : undefined,
  })
  const quotes = useInfiniteQuery({
    queryKey: keys.partySalesWorkPages(partyId),
    queryFn: ({ pageParam, signal }) =>
      fetchSalesWorkPage(
        { partyId, sort: "date_desc", offset: pageParam, limit: PAGE_SIZE },
        signal
      ),
    initialPageParam: 0,
    getNextPageParam: (last, pages) =>
      last.has_more ? pages.length * PAGE_SIZE : undefined,
  })

  const sources = [
    {
      query: invoices,
      entries: uniqueRows(
        (invoices.data?.pages ?? []).flatMap((page) => page.rows)
      )
        .filter((row) => INVOICE_TYPES.has(row.doc_type))
        .map(invoiceEntry),
      // The oldest loaded row of any type bounds what is complete.
      oldest: invoices.data?.pages.at(-1)?.rows.at(-1),
    },
    {
      query: quotes,
      entries: uniqueRows(
        (quotes.data?.pages ?? []).flatMap((page) => page.items)
      )
        .filter((row) => row.kind !== "held_cart")
        .map(quoteEntry),
      oldest: quotes.data?.pages.at(-1)?.items.at(-1),
    },
  ]

  // Rows older than a list's unloaded pages wait until those pages load.
  const cutoffs = sources.flatMap((source) => {
    if (!source.query.hasNextPage || !source.oldest) return []
    const oldest =
      "doc_type" in source.oldest
        ? invoiceEntry(source.oldest)
        : quoteEntry(source.oldest)
    return [oldest.day]
  })
  const cutoff = cutoffs.length ? cutoffs.sort().at(-1) : undefined
  const entries = sources
    .flatMap((source) => source.entries)
    .filter((entry) => !cutoff || entry.day >= cutoff)
    .sort(newestFirst)

  const pending = sources.some((source) => source.query.isPending)
  const failed = sources.find(
    (source) => source.query.error && !source.query.data
  )?.query
  const moreFailed = sources.some((source) => source.query.isFetchNextPageError)
  const hasMore = sources.some((source) => source.query.hasNextPage)
  const loadingMore = sources.some((source) => source.query.isFetchingNextPage)
  const loadMore = () => {
    for (const source of sources) {
      if (source.query.hasNextPage && !source.query.isFetchingNextPage)
        void source.query.fetchNextPage()
    }
  }

  // Loaded pages that hold nothing to show yet (a page of payments, or rows
  // older than the other list's cutoff) load on, so the list never says
  // "nothing yet" while older pages wait. A failure stops it for a retry.
  const waiting =
    !pending &&
    !failed &&
    !moreFailed &&
    !loadingMore &&
    hasMore &&
    entries.length === 0
  useEffect(() => {
    if (waiting) loadMore()
    // `loadMore` reads this render's queries; `waiting` decides each step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [waiting, invoices.data, quotes.data])

  return {
    entries,
    pending,
    failed,
    moreFailed,
    hasMore,
    loadingMore,
    loadMore,
  }
}

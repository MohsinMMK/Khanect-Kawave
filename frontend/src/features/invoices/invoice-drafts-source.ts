import type { DatabaseView } from "@/components/database/database-model"
import type { DatabaseCursorPage } from "@/components/database/use-database-pages"
import {
  fetchInvoiceDraftPage,
  type InvoiceDraftSummary,
} from "@/lib/invoice-drafts"
import { keys } from "@/lib/query-keys"

import { invoiceDraftMineOf } from "./invoice-drafts-database"

/** What the draft list asks the server for. */
export type InvoiceDraftQuery = { search: string; mine: boolean }

/** The server query of a saved view and the settled search. */
export function invoiceDraftQueryOf(
  view: DatabaseView,
  search: string
): InvoiceDraftQuery {
  return { search, mine: invoiceDraftMineOf(view) }
}

/**
 * The cache key of one draft query at one page size, under the business's
 * draft pages (`keys.invoiceDrafts` is business-scoped).
 */
export function invoiceDraftPagesKey(query: InvoiceDraftQuery, limit: number) {
  return keys.invoiceDrafts(JSON.stringify({ ...query, limit }))
}

/*
 * The draft list pages by cursor, so it is a `cursor` register source: each
 * cached page keeps the cursor that continues after it (`next`), and Load
 * more and Download read it from the page itself. Nothing is remembered
 * outside the query cache, so a cached page, a refetch beside a Download
 * or another business never shares or loses a cursor.
 */
export async function fetchInvoiceDrafts(
  query: InvoiceDraftQuery,
  cursor: string | null,
  limit: number
): Promise<DatabaseCursorPage<InvoiceDraftSummary>> {
  const page = await fetchInvoiceDraftPage({
    search: query.search,
    mine: query.mine || undefined,
    cursor,
    limit,
  })
  return { rows: page.items, next: page.next_cursor ?? null }
}

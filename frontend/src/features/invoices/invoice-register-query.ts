import { fetchDocumentPage } from "@/lib/api"
import { collectRegisterRows } from "@/lib/export-table"
import { keys } from "@/lib/query-keys"
import {
  useRegisterPage,
  useRegisterPages,
  type TablePageSize,
} from "@/lib/register-state"
import type { RegisterSort } from "@/lib/types"
import type { InvoicePaymentFilter } from "./invoice-search"

/** One server query behind a register view. */
export type RegisterQuery = {
  scope: "sale" | "sale_return"
  /** The debounced search text written to the URL. */
  settledSearch: string
  /** Qatar business date when the Today filter is on. */
  today: string | undefined
  /** Empty means every payment state. */
  payment: readonly InvoicePaymentFilter[]
  sort: RegisterSort
  limit: number
}

/**
 * Pages of the invoice or return register for one query. Views that show
 * the same query share the cache entry (List, Cards).
 */
export function useInvoicePages(query: RegisterQuery) {
  return useRegisterPages({
    queryKey: keys.documentPages(
      JSON.stringify({ register: "invoices", ...query })
    ),
    fetchPage: (offset, signal) =>
      fetchDocumentPage(
        {
          scope: query.scope,
          search: query.settledSearch || undefined,
          date_from: query.today,
          date_to: query.today,
          payment_state: query.scope === "sale" ? query.payment : undefined,
          sort: query.sort,
          offset,
          limit: query.limit,
        },
        signal
      ),
  })
}

/**
 * One numbered page of the invoice or return List for one query. The
 * register has no server count, so the pager shows Next while the server
 * says more follows.
 */
export function useInvoicePage(
  query: Omit<RegisterQuery, "limit">,
  paging: {
    page: number
    onPageChange: (page: number) => void
    size: TablePageSize
    /** Names the pager when several share the screen. */
    label?: string
  }
) {
  return useRegisterPage({
    queryKey: keys.documentPages(
      JSON.stringify({ register: "invoices", ...query })
    ),
    fetchPage: (offset, limit, signal) =>
      fetchDocumentPage(
        {
          scope: query.scope,
          search: query.settledSearch || undefined,
          date_from: query.today,
          date_to: query.today,
          payment_state: query.scope === "sale" ? query.payment : undefined,
          sort: query.sort,
          offset,
          limit,
        },
        signal
      ),
    label: query.scope === "sale" ? "Invoice pages" : "Return pages",
    ...paging,
  })
}

/**
 * Every invoice or return the register's filters match, in 100-row pages up
 * to `limit`, for a download.
 */
export function collectInvoiceRows(
  query: Omit<RegisterQuery, "limit">,
  limit: number
) {
  return collectRegisterRows(
    (offset, pageSize) =>
      fetchDocumentPage({
        scope: query.scope,
        search: query.settledSearch || undefined,
        date_from: query.today,
        date_to: query.today,
        payment_state: query.scope === "sale" ? query.payment : undefined,
        sort: query.sort,
        offset,
        limit: pageSize,
      }),
    limit
  )
}

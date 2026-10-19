import { fetchDocumentPage } from "@/lib/api"
import { keys } from "@/lib/query-keys"
import { useRegisterPages } from "@/lib/register-state"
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

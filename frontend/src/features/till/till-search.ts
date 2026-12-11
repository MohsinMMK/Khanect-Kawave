import {
  validateInvoicesSearch,
  type InvoicesSearch,
} from "@/features/invoices/invoice-search"
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"

/** The Till's tabs, Sales first. */
export const TILL_TABS = [
  "sales",
  "held",
  "returns",
  "expenses",
  "z-reports",
  "day",
] as const
export type TillTab = (typeof TILL_TABS)[number]

/** `/till`: its tab (Sales when left out), the search and the open record. */
export type TillSearch = Pick<
  InvoicesSearch,
  "q" | "invoice" | "returnFor" | "exchange"
> & {
  tab?: TillTab
  expense?: string
  /** Opens that till's Z report. */
  session?: string
}

export function validateTillSearch(
  search: Record<string, unknown>
): TillSearch {
  const { q, invoice, returnFor, exchange } = validateInvoicesSearch(search)
  return {
    tab: optionalSearchChoice(search.tab, TILL_TABS),
    q,
    invoice,
    returnFor,
    exchange,
    expense: optionalSearchText(search.expense),
    session: optionalSearchText(search.session),
  }
}

/**
 * URL search contracts for the Quotes routes. Defaults (all types, all
 * stages, table view, quotation) stay out of the URL.
 */
import { optionalSearchChoice, optionalSearchText } from "@/lib/route-search"
import type { SalesWorkKind } from "@/lib/types"
import type { StageFilter } from "./quotes-filters"

export const SALES_WORK_KINDS = [
  "quotation",
  "sales_order",
  "held_cart",
] as const satisfies readonly SalesWorkKind[]

const STAGES = [
  "draft",
  "issued",
  "accepted",
  "partially_fulfilled",
  "closed",
  "cancelled",
] as const satisfies readonly Exclude<StageFilter, "all">[]

export type QuotesSearch = {
  q?: string
  type?: SalesWorkKind
  stage?: Exclude<StageFilter, "all">
  view?: "board"
}

export type NewQuoteSearch = {
  /** Omitted for the default quotation. */
  type?: Exclude<SalesWorkKind, "quotation">
  customer?: string
}

export function validateQuotesSearch(
  search: Record<string, unknown>
): QuotesSearch {
  return {
    q: optionalSearchText(search.q),
    type: optionalSearchChoice(search.type, SALES_WORK_KINDS),
    stage: optionalSearchChoice(search.stage, STAGES),
    view: search.view === "board" ? "board" : undefined,
  }
}

export function validateNewQuoteSearch(
  search: Record<string, unknown>
): NewQuoteSearch {
  return {
    type: optionalSearchChoice(search.type, ["sales_order", "held_cart"]),
    customer: optionalSearchText(search.customer),
  }
}

export type QuoteWorkSearch = {
  /** Success flag after issue/accept; cleared on dismiss or navigation. */
  done?: "issued" | "accepted"
}

export function validateQuoteWorkSearch(
  search: Record<string, unknown>
): QuoteWorkSearch {
  return {
    done: optionalSearchChoice(search.done, ["issued", "accepted"]),
  }
}

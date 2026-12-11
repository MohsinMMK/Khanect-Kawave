/**
 * URL search contracts for the Quotes routes. Defaults (List view, all
 * types, all stages, last change first, no open panel, quotation) stay out
 * of the URL.
 */
import {
  optionalSearchChoice,
  optionalSearchPage,
  optionalSearchText,
} from "@/lib/route-search"
import type {
  SalesWorkKind,
  SalesWorkSort,
  SalesWorkSortKey,
} from "@/lib/types"
import { QUOTE_STAGE_VALUES, type QuoteStage } from "./quotes-filters"

const SALES_WORK_KINDS = [
  "quotation",
  "sales_order",
  "held_cart",
] as const satisfies readonly SalesWorkKind[]

/**
 * Register views older links name in the URL. Views now live in the
 * shared database views (quote-database.tsx); `QuotesPage` opens the
 * matching one once and clears the parameter.
 */
const QUOTE_URL_VIEWS = ["list", "board", "cards", "overview"] as const
type QuoteUrlView = (typeof QUOTE_URL_VIEWS)[number]
export type QuoteView = "table" | QuoteUrlView

const QUOTE_SORT_KEYS: readonly SalesWorkSortKey[] = [
  "date",
  "expires",
  "total",
  "customer",
  "number",
]
/** Last change first: the server default, kept out of the URL. */
export const DEFAULT_QUOTE_SORT: SalesWorkSort = "date_desc"

/** The Quotes register's status tabs past All (`status=`). */
export const QUOTE_STATUS_TABS = [
  "drafts",
  "sent",
  "approved",
  "declined",
  "expired",
] as const
export type QuoteStatusTab = (typeof QUOTE_STATUS_TABS)[number]

export type QuotesSearch = {
  view?: QuoteUrlView
  /** The open status tab; All stays out of the URL. */
  status?: QuoteStatusTab
  q?: string
  type?: SalesWorkKind
  stage?: QuoteStage
  sort?: SalesWorkSort
  /** The List page from 2; page 1 stays out of the URL. */
  page?: number
  /** Shows this quote, sales order or held sale in the side panel. */
  quote?: string
}

/** Only an exact `<key>_<asc|desc>`; extra segments are dropped. */
const QUOTE_SORTS: readonly SalesWorkSort[] = QUOTE_SORT_KEYS.flatMap(
  (key) => [`${key}_asc`, `${key}_desc`] as const
)

function parseSort(value: unknown): SalesWorkSort | undefined {
  const sort = optionalSearchChoice(value, QUOTE_SORTS)
  return sort === DEFAULT_QUOTE_SORT ? undefined : sort
}

export function validateQuotesSearch(
  search: Record<string, unknown>
): QuotesSearch {
  const view = optionalSearchChoice(search.view, QUOTE_URL_VIEWS)
  return {
    view,
    status: optionalSearchChoice(search.status, QUOTE_STATUS_TABS),
    q: optionalSearchText(search.q),
    type: optionalSearchChoice(search.type, SALES_WORK_KINDS),
    // Overview shows every stage and has no Stage filter, so a stage never
    // rides along hidden there and returns unseen on the next view.
    stage:
      view === "overview"
        ? undefined
        : optionalSearchChoice(search.stage, QUOTE_STAGE_VALUES),
    sort: parseSort(search.sort),
    page: optionalSearchPage(search.page),
    quote: optionalSearchText(search.quote),
  }
}

export function quoteView(search: QuotesSearch): QuoteView {
  return search.view ?? "table"
}

export function quoteSort(search: Pick<QuotesSearch, "sort">): SalesWorkSort {
  return search.sort ?? DEFAULT_QUOTE_SORT
}

export type NewQuoteSearch = {
  /** Omitted for the default quotation. */
  type?: Exclude<SalesWorkKind, "quotation">
  customer?: string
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
